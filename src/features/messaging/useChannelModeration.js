import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { withLoadDeadline } from "../../lib/loadDeadline.js";

const NONE = Object.freeze({});

// The server's answer to a question, for the reader it was asked for. While the
// question changes (a post or channel arrives) or its read fails, the same
// reader keeps the last answer, so an open form is not lost; the status says it
// is not fresh. Another reader starts with nothing.
function useServerAnswer(load, question, scope) {
  const [answer, setAnswer] = useState(null);
  const [turn, setTurn] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const asks = Boolean(load && question);
  const request = useMemo(() => asks ? { question, scope } : null, [asks, question, scope]);
  useEffect(() => {
    if (!request) return undefined;
    let live = true;
    withLoadDeadline(Promise.resolve().then(() => loadRef.current(request.question.split(","))))
      .then((value) => { if (live) setAnswer({ request, turn, value: value || NONE, status: "ready" }); })
      .catch(() => { if (live) setAnswer((old) => ({ request, turn, status: "failed", value: old?.request.scope === request.scope ? old.value : NONE })); });
    return () => { live = false; };
  }, [request, turn]);
  const again = useCallback(() => setTurn((value) => value + 1), []);
  // Only a "ready" answer can authorize a reminder.
  if (!request) return [NONE, again, "failed"];
  if (answer?.request !== request) return [answer?.request.scope === scope ? answer.value : NONE, again, "pending"];
  return [answer.value, again, answer.turn === turn ? answer.status : "pending"];
}

/** What the reader may do with each of these posts: [rights by post id, ask again]. */
export function useChannelPostRights(api, posts, scope) {
  const ids = posts.filter((post) => !post.practice && !post.pending).map((post) => post.id).sort().join(",");
  return useServerAnswer(api?.channelPostRights, ids, scope);
}

/** The posting rule of each of these channels, by channel id. */
export function useChannelPostingRules(api, spaces, scope) {
  return useChannelPostingCheck(api, spaces, scope).rules;
}

export function useChannelPostingCheck(api, spaces, scope, selectedSpaceId) {
  // A deep-linked thread can sit outside the first page of spaces.
  const ids = new Set((spaces || []).map((space) => space.id));
  if (selectedSpaceId) ids.add(selectedSpaceId);
  const [rules, again, status] = useServerAnswer(api?.channelPostingRules, [...ids].sort().join(","), scope);
  // The answer carries the reason of each removed title: one more is asked for.
  const removedTitles = (spaces || []).reduce((count, space) => count + (space.threads || []).filter((thread) => thread.title_removed_at).length, 0);
  const known = useRef(removedTitles);
  useEffect(() => { if (known.current !== removedTitles) { known.current = removedTitles; again(); } }, [removedTitles, again]);
  return { rules, again, status };
}

/** Calls `onRemoved` when a post or title of this thread was removed while it is open. */
export function useChannelRemovals(api, chapterId, threadId, onRemoved) {
  const callback = useRef(onRemoved);
  callback.current = onRemoved;
  const shownThread = useRef(threadId);
  shownThread.current = threadId;
  const listen = api?.onChannelPostRemoved;
  const listenRef = useRef(listen);
  listenRef.current = listen;
  const listens = Boolean(listen && chapterId && threadId);
  useEffect(() => {
    if (!listens) return undefined;
    return listenRef.current(chapterId, (removedThreadId) => { if (removedThreadId === shownThread.current) callback.current(); });
  }, [listens, chapterId]);
}
