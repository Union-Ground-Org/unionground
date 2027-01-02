// Which union a member's conversation with the Stewards belongs to.
//
// A member has one general Chapter steward conversation in each union, and
// only that union's Stewards read it. The server decides which union that is
// (private.item_union, 20261221034070); this is the same rule over what a
// member may read of their own: the union recorded on the conversation, and
// their own membership rows. The website and both phone apps use it, so they
// open the same conversation. For a member of one union it changes nothing.

/** The member's own memberships, or null when they could not be read. */
export async function loadMemberUnions(client, userId) {
  if (!client || !userId) return null;
  try {
    const { data, error } = await client.from("organization_memberships")
      .select("organization_id,created_at,revoked_at").eq("user_id", userId).limit(100);
    return error ? null : normalizeMemberUnions(data);
  } catch { // swallow-ok: unread memberships are unknown; the page goes by the recorded union and the server decides the rest.
    return null;
  }
}

export function normalizeMemberUnions(rows) {
  if (!Array.isArray(rows)) return null;
  return rows.flatMap((row) => {
    const from = Date.parse(row?.created_at);
    if (typeof row?.organization_id !== "string" || !Number.isFinite(from)) return [];
    const until = row.revoked_at ? Date.parse(row.revoked_at) : null;
    return [{ organizationId: row.organization_id, from, until: Number.isFinite(until) ? until : null }];
  });
}

// The union's id; null when the server could not show one either; undefined
// when this reader does not know (the memberships were not read).
export function conversationUnion(conversation, unions, openUnionId) {
  if (conversation?.organizationId) return conversation.organizationId;
  if (!unions?.length) return undefined;
  if (unions.length === 1) return unions[0].organizationId;
  const at = Date.parse(conversation?.createdAt);
  if (!Number.isFinite(at)) return undefined;
  let possible = unions.filter((union) => union.from <= at && (union.until === null || union.until > at));
  if (possible.length === 0) {
    // Older than every recorded membership: the first one.
    const first = Math.min(...unions.map((union) => union.from));
    possible = unions.filter((union) => union.from === first);
  }
  if (possible.length === 1) return possible[0].organizationId;
  // Several on that date and none recorded: the one joined first keeps it,
  // while the member has it open.
  const open = possible.find((union) => union.organizationId === openUnionId);
  return open && possible.every((union) => union === open || union.from > open.from) ? open.organizationId : null;
}

// Unknown counts as the open union's: the server decides at the send.
export function inOpenUnion(conversation, unions, openUnionId) {
  if (!openUnionId) return true;
  const union = conversationUnion(conversation, unions, openUnionId);
  return union === undefined || union === openUnionId;
}

// What a conversation says of its union: "open", "other" or "left"; null for a
// member of one union, who sees what they saw before.
export function unionStanding(conversation, unions, openUnionId) {
  if (!openUnionId) return null;
  const union = conversationUnion(conversation, unions, openUnionId);
  if (union === undefined) return null;
  if (union === openUnionId) return unions?.length > 1 ? "open" : null;
  const membership = unions?.find((entry) => entry.organizationId === union);
  return membership && membership.until !== null ? "left" : "other";
}

/**
 * The server's own answer for a member of several unions: of each of their
 * conversations with Stewards, the union's name and whether a Steward there can
 * read a message now (public.get_my_steward_conversation_unions). By
 * conversation id; null when it could not be read. A database without the
 * function answers {}: the page says what it said before and does not ask again.
 */
export async function loadConversationUnions(client) {
  if (!client) return null;
  try {
    const { data, error } = await client.rpc("get_my_steward_conversation_unions");
    if (error) return error.code === "PGRST202" ? {} : null;
    if (!Array.isArray(data)) return null;
    return Object.fromEntries(data.flatMap((row) => typeof row?.conversationId === "string" && typeof row.stewardCanRead === "boolean"
      ? [[row.conversationId, { union: typeof row.union === "string" && row.union.trim() ? row.union.trim() : null, stewardCanRead: row.stewardCanRead }]] : []));
  } catch { // swallow-ok: an unread answer leaves the words the page had before; the server decides at the send.
    return null;
  }
}

// Whether to ask again with the next list of conversations: after a failure, and
// while a conversation has nobody to read it, because a Steward can come back.
export function asksConversationUnionsAgain(told) {
  return told === null || Object.values(told).some((row) => !row.stewardCanRead);
}

/**
 * What a conversation says of its union, on the website and the phones. null
 * for a member of one union. `openName` and `openCanRead` are what the page
 * knows of the open union; `told` is loadConversationUnions' answer. `before`:
 * - "refused": the server would refuse a message now;
 * - "waits": a conversation with one named Steward keeps it, unread;
 * - "left": the member left the union and the server has not said more.
 */
export function conversationUnionWords(conversation, { unions, openUnionId, openName = null, openCanRead = null, told = null }) {
  const standing = unionStanding(conversation, unions, openUnionId);
  if (!standing) return null;
  const answer = told?.[conversation.id] ?? null;
  const canRead = (standing === "open" && !conversation.stewardUserId ? openCanRead : null) ?? answer?.stewardCanRead ?? null;
  const before = canRead === false ? (conversation.stewardUserId ? "waits" : "refused") : standing === "left" && canRead === null ? "left" : null;
  return { standing, name: (standing === "open" ? openName : null) ?? answer?.union ?? null, before };
}

// Whether the memberships would tell more than the conversations already do.
export function needsMemberUnions(conversations, openUnionId) {
  return Boolean(openUnionId) && (Array.isArray(conversations) ? conversations : [])
    .some((conversation) => conversation?.counterpartRole === "steward");
}
