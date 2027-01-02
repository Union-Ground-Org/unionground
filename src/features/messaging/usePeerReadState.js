import { useEffect, useMemo, useRef } from "react";

// Read state belongs to the reader. Bind completions to this account,
// serialize the opposite writes, and never clear messages that arrived after
// the read started. Only the server's confirmed count changes the inbox.
export function usePeerReadState({ memberId, api, conversation, workspace, onChange, practice = false }) {
  const owner = api?.readStateScope ?? api;
  const scope = useMemo(() => ({ memberId, owner, live: true, reads: new Map(), markingUnread: new Map() }), [memberId, owner]);
  const latest = useRef(null);
  latest.current = { scope, workspace, onChange, conversationId: conversation?.id };
  useEffect(() => {
    scope.live = true;
    return () => { scope.live = false; };
  }, [scope]);
  const current = () => scope.live && latest.current?.scope === scope;

  function apply(id, snapshot, result, unread) {
    if (!Number.isSafeInteger(result?.unreadCount) || result.unreadCount < 0) throw new Error("Read state unavailable");
    if (!current()) return;
    latest.current.onChange((value) => {
      if (!current() || !value) return value;
      return { ...value, conversations: (value.conversations || []).map((item) => {
        if (item.id !== id || item.updatedAt !== snapshot.updatedAt
          || JSON.stringify(item.messages?.map((message) => message.id)) !== JSON.stringify(snapshot.messages?.map((message) => message.id))) return item;
        const newestInbound = unread ? item.messages?.findLast((message) => !message.sentByMe)?.id : null;
        return { ...item, unreadCount: result.unreadCount, messages: (item.messages || []).map((message) => ({
          ...message, unread: unread ? (message.unread === true || message.id === newestInbound) : false,
        })) };
      }) };
    });
  }

  function markRead(id) {
    if (scope.reads.has(id)) return scope.reads.get(id);
    const snapshot = latest.current.workspace?.conversations?.find((item) => item.id === id);
    const pending = Promise.resolve().then(async () => {
      if (!current() || scope.markingUnread.has(id) || practice || !snapshot || !api?.markRead) throw new Error("Read state unavailable");
      const result = await api.markRead(id);
      apply(id, snapshot, result, false);
      return { status: "committed" };
    }).finally(() => { if (scope.reads.get(id) === pending) scope.reads.delete(id); });
    scope.reads.set(id, pending);
    return pending;
  }

  async function markUnread(id) {
    if (!current() || practice || !api?.markUnread) throw new Error("Read state unavailable");
    const snapshot = latest.current.workspace?.conversations?.find((item) => item.id === id);
    if (!snapshot) throw new Error("Read state unavailable");
    scope.markingUnread.set(id, "pending");
    try {
      // Hand the intent to the session owner at the press. That owner waits
      // for opening reads even if this view unmounts during the wait.
      const result = await api.markUnread(id);
      apply(id, snapshot, result, true);
      if (result.unreadCount === 0 || !current() || latest.current.conversationId !== id) scope.markingUnread.delete(id);
      else scope.markingUnread.set(id, "done");
      return result.unreadCount > 0 ? "marked" : "nothing";
    } catch (error) {
      scope.markingUnread.delete(id);
      throw error;
    }
  }

  useEffect(() => {
    // A pending intent still blocks an opposite read. A completed intent
    // protects only the reader it closes, including direct peer-to-peer moves.
    for (const [id, state] of scope.markingUnread) {
      if (state === "done" && id !== conversation?.id) scope.markingUnread.delete(id);
    }
    if (!conversation) return undefined;
    if (practice || !api?.markRead || !(conversation.unreadCount > 0) || scope.markingUnread.has(conversation.id)) return undefined;
    let live = true;
    // StrictMode's discarded setup must not start a write.
    Promise.resolve().then(() => live ? markRead(conversation.id) : null).catch(() => {}); // swallow-ok: retain the unread count; reopening retries
    return () => { live = false; };
  // A new server projection or a reopened reader may need a new mark.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation, scope, practice]);

  return { markRead, markUnread };
}
