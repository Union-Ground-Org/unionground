import { channelBlocksProjection, officesUnknown } from "./blockedChannelPosts.js";
import { createBlockRecord, createBlockRule } from "./blockRule.js";
import { CHANNEL_BLOCK_READS } from "./channelBlockReads.js";
import { confirmedChannelBlocks } from "./channelBlocks.js";

// Retain confirmed private-chat state in the session loader, which
// outlives Messages. A stale refresh or leaving the page cannot undo a write;
// the next good read of the peer list is authoritative, as for steward chats.
const RESOURCES = Object.freeze(["rpc:list_reward_peer_contact"]);

export function confirmedPeerReadProjection(id, snapshot, result, unread) {
  if (!Number.isSafeInteger(result?.unreadCount) || result.unreadCount < 0) throw new Error("Read state unavailable");
  const covered = new Set(snapshot?.messages?.map((message) => message.id));
  return (data) => {
    if (!data?.peerContact?.conversations?.some((item) => item.id === id)) return data;
    return { ...data, peerContact: { ...data.peerContact, conversations: data.peerContact.conversations.map((item) => {
      if (item.id !== id) return item;
      const newest = unread && result.unreadCount > 0 ? item.messages?.findLast((message) => !message.sentByMe)?.id : null;
      const messages = (item.messages || []).map((message) => ({ ...message, unread: message.sentByMe ? false
        : unread ? (message.unread === true || message.id === newest) : covered.has(message.id) ? false : message.unread === true }));
      // A newer inbound message outside the write's snapshot stays unread.
      const unreadCount = Math.max(result.unreadCount, messages.filter((message) => message.unread).length);
      return { ...item, unreadCount, messages };
    }) } };
  };
}

const BLOCK_STATES = new Set(["open", "closed", "blocked_by_viewer"]);

export function confirmPeerContactReadWrites(api, { userId, getLoader, getData, setData, isCurrent, reads: intents = new Map(), blocks = createBlockRecord(), reread = async () => {} }) {
  if (!api) return api;
  const rule = createBlockRule({ record: blocks, getLoader, reread, lists: [...RESOURCES, ...CHANNEL_BLOCK_READS] });
  // The private chat's own new state. Channels are read again after a
  // block, and that projection must not bring back the list from before it.
  // After a lost answer the page passes the state it read: the
  // session's own read of the list may have failed at that moment. It passes why
  // a chat is closed too, or null; without that word the known reason stays.
  function confirmBlockState(id, state, closedReason = undefined) {
    const loader = getLoader();
    if (!BLOCK_STATES.has(state) || !isCurrent() || !loader || loader.userId !== userId) return;
    const next = { state, ...(closedReason === undefined ? {} : { closedReason: closedReason ?? undefined }) };
    const apply = (data) => data?.peerContact?.conversations?.some((item) => item.id === id && Object.keys(next).some((key) => item[key] !== next[key]))
      ? { ...data, peerContact: { ...data.peerContact, conversations: data.peerContact.conversations.map((item) => item.id === id ? { ...item, ...next } : item) } }
      : data;
    loader.confirmProjection(`peer-block-state:${id}`, RESOURCES, apply);
    setData?.((data) => data?.member?.id === userId ? apply(data) : data);
  }
  // The page waits for every list before it draws anew. A block one list has already
  // brought does not wait for the others: it hides now. Nothing is shown again here.
  function hideKnownBlocks() {
    const loader = getLoader();
    if (loader?.userId === userId && isCurrent()) rule.settle();
    const known = loader && isCurrent() && loader.userId === userId && CHANNEL_BLOCK_READS.length ? loader.known?.(CHANNEL_BLOCK_READS[0]).data : null;
    const onScreen = getData?.()?.product?.channelBlocks?.people ?? [];
    if (!known?.people?.some((person) => !onScreen.includes(person))) return;
    setData?.((data) => data?.member?.id === userId
      ? channelBlocksProjection({ ...known, people: [...new Set([...known.people, ...(data.product?.channelBlocks?.people ?? [])])] })(data) : data);
  }
  async function setBlock(id, blocked) {
    const loader = getLoader();
    const before = rule.heldSince(id);
    const wholeLists = (of) => of?.known?.(CHANNEL_BLOCK_READS[0])?.answers ?? 0;
    const listsBefore = wholeLists(loader);
    let result;
    try {
      result = await api.setBlock(id, blocked);
      // Empty, or about another chat: like a gateway's answer, it does not say what is stored.
      if (isCurrent() && result?.id !== id) throw Object.assign(new Error("Block not confirmed"), { status: 502 });
    } catch (error) {
      // The write may be stored: no list read before it counts any more.
      if (isCurrent() && loader && loader === getLoader()) loader.invalidateResources(RESOURCES);
      throw error;
    }
    if (!isCurrent()) return result;
    // Nothing is shown by this answer. `waiting` ends when the lists were asked for again.
    if (!blocked) return { ...result, waiting: rule.unblocked(id, before, result.unblockedId) };
    // Also when the chapter changed meanwhile: the block is the person's, whatever loader reads now.
    rule.hold(id, "blocked_by_viewer");
    const session = getLoader();
    if (!session || session.userId !== userId) return result;
    confirmBlockState(id, "blocked_by_viewer");
    // While the website does not read the blocks, the next load would bring the
    // posts back: the channels stay as they are.
    if (!CHANNEL_BLOCK_READS.length) return result;
    const chapterId = getData?.()?.member?.chapterId;
    // A whole list that came since the press names the chapter that is open now, also
    // while the page still shows the one before: it keeps its chapter and its offices.
    const newerList = wholeLists(session) > (session === loader ? listsBefore : 0);
    // Without a whole list from before, one block is not the list: the sentence stays.
    const merged = (previous) => {
      const chapter = (newerList && previous?.chapterId) || (chapterId ?? previous?.chapterId);
      const next = confirmedChannelBlocks(previous, result, blocked, chapter);
      if (!next) return null;
      // A delayed answer from another chapter confirms the person, not their
      // office here. Keep this chapter's decision if it already lists them.
      if (result.chapterId !== next.chapterId) {
        const person = result.blockedOfficialId ?? result.blockedId;
        if (next.chapterId && previous?.chapterId === next.chapterId && previous.people?.includes(person)) return previous;
        return { ...next, partial: true };
      }
      // Stamping this block with the current chapter cannot verify the earlier people's offices.
      return { ...next, partial: !previous?.people || Boolean(previous.partial) || officesUnknown(previous, next.chapterId) };
    };
    // The list stands for this chat's block from now on.
    const after = (previous) => {
      const next = merged(previous);
      return next && previous?.chats ? { ...next, chats: [...new Set([...previous.chats, id])] } : next;
    };
    if (!after(null)) return result;
    // Retire reads started before the write. A failed replacement then
    // projects the confirmed list, not the one from before the block.
    session.confirmRows("rpc:get_my_channel_blocks", after);
    // What is on screen follows now, before that read answers.
    setData?.((data) => data?.member?.id === userId ? channelBlocksProjection(after(data.product?.channelBlocks))(data) : data);
    return result;
  }
  async function write(id, unread) {
    if (!isCurrent()) throw new Error("Session changed");
    const loader = getLoader();
    const snapshot = getData()?.peerContact?.conversations?.find((item) => item.id === id);
    const result = unread ? await api.markUnread(id) : await api.markRead(id);
    const apply = confirmedPeerReadProjection(id, snapshot, result, unread);
    if (!isCurrent()) return result;
    // A disposed loader ignores confirmation; a replacement session receives
    // no count, including a later login as the same person.
    loader?.confirmProjection(`peer-read-state:${id}`, RESOURCES, apply);
    if (loader && loader === getLoader()) setData((data) => data?.member?.id === userId ? apply(data) : data);
    return result;
  }
  function enqueue(id, unread) {
    const previous = intents.get(id);
    let dispatch;
    const pending = new Promise((resolve, reject) => {
      dispatch = () => { void write(id, unread).then(resolve, reject); };
    });
    // Register both intents before dispatch. The session-owned tail survives
    // remounts and token refreshes, and includes confirmation, not just the RPC.
    intents.set(id, pending);
    if (previous) void previous.then(dispatch, dispatch);
    else dispatch();
    const settle = () => { if (intents.get(id) === pending) intents.delete(id); };
    void pending.then(settle, settle);
    return pending;
  }
  return { ...api, readStateScope: intents,
    ...(api.setBlock ? { setBlock, confirmBlockState, hideKnownBlocks, keepBlocks: rule.keepBlocks, heldState: rule.heldState, startOwnRead: rule.startOwnRead, onBlocks: rule.onBlocks,
      heldSince: rule.heldSince, unblocked: rule.unblocked, unblockState: rule.unblockState, askAgain: rule.askAgain, askedAgain: rule.askedAgain, unblockedPerson: rule.unblockedPerson } : {}),
    ...(api.markRead ? { markRead: (id) => enqueue(id, false) } : {}),
    ...(api.markUnread ? { markUnread: (id) => enqueue(id, true) } : {}),
  };
}
