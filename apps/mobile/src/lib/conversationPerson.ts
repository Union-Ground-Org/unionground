// Tooling ledger 1444 (record #13576 follow-up): the person floating at the top
// of a conversation between two people is the other side of it. A thread
// stores one title and one set of initials for both readers, written for the
// member (the steward's), so a steward reading a member's thread saw their own
// initials over the thread's subject. The other person's name comes from
// their own newest message in the loaded history; a thread where they have
// not written yet keeps the stored title and initials, and so does a member's
// general steward thread that more than one steward has answered (tooling
// ledger 1457 a), so the name at the top does not follow whoever wrote last.

export type SenderKind = 'member' | 'steward';
type Sent = { senderKind: SenderKind; senderName: string | null | undefined };

/** The kind of sender on the other side from the reader. */
export function otherSenderKind(readerIsStaff: boolean): SenderKind {
  return readerIsStaff ? 'member' : 'steward';
}

/**
 * The other side's sender name in the loaded messages, or null when they have
 * not written or more than one person on that side has.
 */
export function otherSenderName(messages: readonly Sent[], other: SenderKind): string | null {
  let found: string | null = null;
  for (const message of messages) {
    const name = message?.senderKind === other ? message.senderName?.trim() : '';
    if (!name) continue;
    if (found !== null && found !== name) return null;
    found = name;
  }
  return found;
}
