import { useEffect, useRef, useState } from "react";
import { asksConversationUnionsAgain, loadConversationUnions, loadMemberUnions, needsMemberUnions } from "./memberUnions.js";

// The member's own memberships, read once per member and open union,
// to place Steward conversations or explain the Forms archive. null until
// read or when it could not be read: the page then goes by the union recorded
// on each conversation, and the server decides the rest. `pending` is true for
// at most three seconds, while an older conversation without a recorded union
// waits for the answer. A read that failed is made again with the next list
// of conversations, as on the phones, and holds nothing meanwhile.
const WAIT_MS = 3_000;
const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms, null); });
export function useMemberUnions({ client, userId, organizationId, conversations, skip = false, forFormArchive = false, forMessages = false }) {
  const needed = forFormArchive ? Boolean(organizationId) : needsMemberUnions(conversations, organizationId);
  const key = !skip && client && userId && needed ? `${userId} ${organizationId}` : "";
  const [read, setRead] = useState({ key: "", unions: null });
  const reading = useRef(null);
  const answered = Boolean(key) && read.key === key;
  const failed = answered && read.unions === null;
  const failedWith = useRef(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const before = failedWith.current;
    failedWith.current = failed ? conversations : null;
    if (failed && before !== null && before !== conversations) setAttempt((count) => count + 1);
  }, [conversations, failed]);
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    reading.current = Promise.race([loadMemberUnions(client, userId), later(WAIT_MS)]);
    void reading.current.then((unions) => { if (live) setRead({ key, unions }); });
    return () => { live = false; };
  }, [attempt, client, key, userId]);
  const unions = answered ? read.unions : null;
  // For Messages of a member of several unions: the name of each conversation's
  // union and whether a Steward there can read it. Nothing waits for it. Asked
  // again for a new conversation, and with the next list after a failure or
  // while a conversation has nobody to read it.
  const base = forMessages && unions?.length > 1 ? key : "";
  const asked = base && `${base} ${(conversations || []).filter((row) => row?.counterpartRole === "steward").map((row) => row.id).sort().join(",")}`;
  const [told, setTold] = useState({ base: "", asked: "", value: null, openWith: null });
  const [turn, setTurn] = useState(0);
  const list = useRef(conversations);
  list.current = conversations;
  useEffect(() => {
    if (told.asked === asked && told.openWith && told.openWith !== conversations) setTurn((count) => count + 1);
  }, [asked, conversations, told]);
  useEffect(() => {
    if (!asked) return undefined;
    let live = true;
    void loadConversationUnions(client).then((value) => {
      if (live) setTold((old) => ({ base, asked, openWith: asksConversationUnionsAgain(value) ? list.current : null, value: value ?? (old.base === base ? old.value : null) }));
    });
    return () => { live = false; };
  }, [asked, base, client, turn]);
  return {
    unions,
    conversationUnions: base && told.base === base ? told.value : null,
    multipleActive: forFormArchive && new Set(unions?.filter((row) => row.until === null).map((row) => row.organizationId)).size > 1,
    // For what is sent at once, with no conversation shown first.
    settled: async () => (key && !answered ? reading.current : unions),
    pending: Boolean(key) && !answered && (conversations || []).some((row) => row?.counterpartRole === "steward" && !row.organizationId),
  };
}
