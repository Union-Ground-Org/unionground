// The signed-in person's private two-person conversations, read and answered
// through the website's own functions (src/lib/peerConversations.ts; #9162).

import {
  PeerBlockUnconfirmed,
  loadContactableOfficers,
  loadPeerConversations,
  markPeerConversationRead,
  sendPeerMessage,
  setPeerConversationBlock,
  startOfficerConversation,
  type ContactableOfficer,
  type PeerConversation,
  type PeerConversationState,
  type PeerMessage,
  type PeerRpc,
} from '../lib/peerConversations';
import type { Session } from '@supabase/supabase-js';
import { loadChannelBlocks } from '../../../../src/features/messaging/channelBlocks.js';
import { liveChannelStore } from '../data/liveChannels';
import { sessionIDFromAccessToken } from '../lib/sessionLineage';
import { captureSessionWriter, getSupabaseClient } from './supabase';

// Reads go through the shared client: their answers are dropped by the
// screens' scope and alive checks if the account changes, and they write
// nothing.
function peerRpc(): PeerRpc | null {
  const client = getSupabaseClient();
  return client ? (name, args) => client.rpc(name, args) : null;
}

// SEC-UG-PRIVATE-MESSAGE-SEND-GOES-OUT-UNDER-WHOEVER-IS-SIGNED-IN-20261119
// (#9203): a write carries the session of the person who started it. The
// shared client reads its session only when the request leaves, after the
// auth lock, so a write started by one person could go out under the next
// person's token while an account change was in flight. Each writer is given
// the screen's session; it refuses (null, which every writer turns into its
// own not-sent error, keeping the draft) when the shared client's current
// session is no longer that person's, and otherwise sends through a client
// fixed to the token that same read returned, so a change that starts after
// the check cannot change the sender either.
function sessionPeerRpc(session: Session | null): Promise<PeerRpc | null> {
  return checkedPeerRpc(captureSessionWriter(session));
}

async function checkedPeerRpc(writer: ReturnType<typeof captureSessionWriter>): Promise<PeerRpc | null> {
  try {
    const captured = await writer.client();
    return (name, args) => captured.rpc(name, args);
  } catch {
    return null; // swallow-ok: each peer writer reports its own refusal and keeps the draft
  }
}

type ReadConfirmation = { userID: string; conversationID: string; unreadCount: number };
type Listener = (confirmation?: ReadConfirmation) => void;
const listeners = new Set<Listener>();

// Messages re-reads its list when a conversation screen sends, blocks or
// unblocks, or a first message to an officer starts a conversation, so the
// row follows at once instead of at the next poll.
export function subscribePeerConversations(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function loadMyPeerConversations(): Promise<PeerConversation[]> {
  return loadPeerConversations(peerRpc());
}

function changed(confirmation?: ReadConfirmation): void {
  for (const listener of [...listeners]) listener(confirmation);
}

/**
 * Tooling ledger 1712 (c): a peer message sent another way (a task or form
 * named through send_conversation_named_item, #14123) tells Messages too, so
 * its row follows at once like a plain send.
 */
export function peerConversationsChanged(): void {
  changed();
}

export async function sendMyPeerMessage(session: Session | null, conversationID: string, draft: string, operationID?: string): Promise<PeerMessage> {
  const saved = await sendPeerMessage(await sessionPeerRpc(session), conversationID, draft, operationID);
  changed();
  return saved;
}

const blockRequests = new Map<string, symbol>();

export async function setMyPeerConversationBlock(session: Session | null, conversationID: string, blocked: boolean,
  scope?: { chapterID: string | null; current: () => boolean }): Promise<PeerConversationState> {
  const writer = captureSessionWriter(session);
  const key = JSON.stringify([writer.userId, conversationID]);
  const request = Symbol();
  const login = sessionIDFromAccessToken(session?.access_token ?? '');
  blockRequests.set(key, request);
  let answer: Awaited<ReturnType<typeof setPeerConversationBlock>> | undefined;
  let unconfirmed = false;
  try {
    answer = await setPeerConversationBlock(await checkedPeerRpc(writer), conversationID, blocked);
    return answer.state;
  } catch (error) {
    if (!(error instanceof PeerBlockUnconfirmed) || !await writer.isCurrent() || (scope && !scope.current())) throw error;
    // It may be stored: read the chat again. When it is as asked for, it was.
    unconfirmed = true;
    const found = await loadMyPeerConversations().then((list) => list.find((item) => item.id === conversationID)?.state, () => undefined);
    if (found !== undefined && (found === 'blocked_by_viewer') === blocked) return found;
    throw error;
  } finally {
    // Keep the server acknowledgement, but never publish to another account.
    // A lost answer still calls for a refresh for the originating reader.
    const current = await writer.isCurrent();
    // Named with every answer: an office held in an earlier sign-in must not count again.
    const signIn = login ? { login } : {};
    // Stored or not, and of whom, is not known: until the list is read, the channel says that a post may show.
    // Nor is it known whether somebody whose office is in another chapter than this one holds one here.
    const officeElsewhere = Boolean(answer?.officialChapterID && answer.officialChapterID !== scope?.chapterID);
    const inDoubt = unconfirmed || officeElsewhere || Boolean(answer && !answer.blockedID && !answer.unblockedID);
    const named: [] | [{ login?: string; inDoubt?: boolean }] = login || inDoubt ? [{ ...signIn, ...(inDoubt ? { inDoubt } : {}) }] : [];
    const newest = blockRequests.get(key) === request;
    if (newest) blockRequests.delete(key);
    if (current && (!scope || scope.current())) {
      // A newer press may have been answered, and the channels read again, before
      // this one was stored. Which of the two stands only the server knows.
      if (!newest) {
        if (answer || unconfirmed) { liveChannelStore.blocksChanged(null, writer.userId, { inDoubt: true }); changed(); }
      } else {
        if (answer?.unblockedID) liveChannelStore.blocksChanged(null, writer.userId, { unblockedID: answer.unblockedID, ...signIn });
        else if (answer?.blockedID && answer.officialChapterID && answer.officialChapterID === scope?.chapterID) {
          liveChannelStore.blocksChanged(answer.blockedID, writer.userId, {
            officialChapterID: answer.officialChapterID, loginCurrent: scope.current, ...signIn,
          });
        } else liveChannelStore.blocksChanged(answer?.blockedID ?? null, writer.userId, ...named);
        if (answer || unconfirmed) changed();
      }
    }
  }
}

/**
 * Whether a block also reaches chapter channels on this server (#15989), so the
 * confirm step promises only what will happen. No answer counts as no.
 */
export async function blockReachesChannels(): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    return await loadChannelBlocks(client) !== null;
  } catch {
    return false; // swallow-ok: the block itself works the same; only the extra sentence is left out
  }
}

// An explicit unread after leaving a chat must outlast the opening read.
// Serialize only this reader's marks on this chat; every call revalidates
// its own captured session after waiting.
const marking = new Map<string, Promise<number>>();

export async function markMyPeerConversationRead(
  session: Session | null, conversationID: string, action: 'read' | 'unread' = 'read', stillVisible?: () => boolean,
): Promise<number> {
  if (!session) throw new Error('No reader');
  const userID = session.user.id;
  const key = JSON.stringify([userID, conversationID]);
  const writer = captureSessionWriter(session);
  const previous = marking.get(key);
  const write = async () => {
    if (previous) await previous.catch(() => undefined); // swallow-ok: the earlier caller handles its own failure
    const rpc = await checkedPeerRpc(writer);
    // An automatic mark may wait for an earlier write or a session refresh.
    // Recheck the originating screen immediately before sending it.
    if (stillVisible && !stillVisible()) throw new Error('Private conversation no longer visible');
    const unreadCount = await markPeerConversationRead(rpc, conversationID, action);
    changed({ userID, conversationID, unreadCount });
    return unreadCount;
  };
  const pending = write();
  marking.set(key, pending);
  try {
    return await pending;
  } finally {
    if (marking.get(key) === pending) marking.delete(key);
  }
}

export function loadMyContactableOfficers(): Promise<ContactableOfficer[]> {
  return loadContactableOfficers(peerRpc());
}

export async function startMyOfficerConversation(session: Session | null, officerID: string, draft: string, operationID?: string): Promise<PeerConversation> {
  const conversation = await startOfficerConversation(await sessionPeerRpc(session), officerID, draft, operationID);
  changed();
  return conversation;
}
