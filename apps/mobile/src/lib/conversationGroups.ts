// REQ-UNIONGROUND-PHONE-CONVERSATION-MUSE-LOOK-20261209 (#13576):
// in a conversation between two people, messages one person
// sends in a row form a group, and the time shows once, above the group.
// Nothing sits under each bubble. A new day always starts a new group, and the
// group's time line then names the day as well.

export type ConversationGroupRow<T> = {
  message: T;
  /** The first message of a group: its time line is drawn above it. */
  groupStart: boolean;
  /** The first message of a day (also a group start). */
  newDay: boolean;
};

export function conversationGroups<T>(
  messages: readonly T[],
  senderOf: (message: T) => string,
  dayOf: (message: T) => string,
): ConversationGroupRow<T>[] {
  return messages.map((message, index) => {
    const previous = index > 0 ? messages[index - 1] : undefined;
    const newDay = previous === undefined || dayOf(previous) !== dayOf(message);
    const groupStart = newDay || senderOf(previous as T) !== senderOf(message);
    return { message, groupStart, newDay };
  });
}

/** The character count shows only from 90% of the limit. */
export const CONVERSATION_COUNT_FROM = 0.9;

export function conversationCountShows(length: number, limit: number): boolean {
  return length >= Math.floor(limit * CONVERSATION_COUNT_FROM);
}

/**
 * The message field grows to three lines at the reader's text size before it
 * scrolls, so its placeholder and a short message are never clipped at the
 * largest size (#13576; 2.3).
 */
export function composerMaxHeight(fontScale: number): number {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  return Math.max(120, Math.ceil(22 * scale * 3 + 20));
}

/**
 * A message's spoken name from its parts (sender, time and text; Edited; its
 * reactions), joined with a full stop unless a part already ends a sentence.
 */
export function spokenMessage(parts: readonly (string | null | undefined)[]): string {
  let spoken = '';
  for (const part of parts) {
    if (!part) continue;
    const stop = /[.!?…]$/.test(spoken) ? ' ' : '. ';
    spoken = spoken ? `${spoken}${stop}${part}` : part;
  }
  return spoken;
}
