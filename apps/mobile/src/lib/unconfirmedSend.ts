import type { MemberMessage } from '../models/member';

export const MESSAGE_NOT_CONFIRMED = 'Your message was not confirmed. It remains in the composer so you can try again.';

/** A message whose answer never came, and what was on screen before it was sent. */
export type UnconfirmedSend = {
  scope: number;
  /** What was sent: the composer's text without the spaces around it. */
  body: string;
  senderKind: MemberMessage['senderKind'];
  /** The account that sent it. */
  senderID: string | null;
  parentID: string | null;
  known: ReadonlySet<string>;
  /** Messages with the same words that were saved but never shown: a read that failed after they were sent. */
  unseen: number;
};

/** Several Stewards can answer one member, and another's same words are not this message. The member's side has one writer. */
function sameWriter(sent: UnconfirmedSend, row: MemberMessage): boolean {
  return row.senderKind === sent.senderKind && (row.senderKind === 'member' || (row.senderID !== undefined && row.senderID === sent.senderID));
}

/** Whether a read of the thread holds the message: new since the send, same writer, same words, same message answered. */
export function sentMessageArrived(sent: UnconfirmedSend, scope: number, rows: readonly MemberMessage[]): boolean {
  return sent.scope === scope && rows.filter((row) => !sent.known.has(row.id) && !row.redactedAt && sameWriter(sent, row)
    && row.body.trim() === sent.body && (row.parentMessageID ?? null) === sent.parentID).length > sent.unseen;
}

/** The two carry the same words from the same side, in answer to the same message. */
export function sameSentWords(a: UnconfirmedSend, b: UnconfirmedSend): boolean {
  return a.scope === b.scope && a.body === b.body && a.senderKind === b.senderKind && a.parentID === b.parentID;
}
