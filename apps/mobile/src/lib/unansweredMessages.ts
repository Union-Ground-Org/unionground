import { useEffect, useRef, useState } from 'react';
import { createOperationKeys, type OperationKeys } from '../../../../src/lib/operationKey.js';
import { useApp } from '../state/AppProvider';
import { conversationPlace, sendWasRefused, sentMessagesSurface, type useSentWords } from './leftWords';
import type { NativeUiKey } from './nativeUiCopy';
import type { RetainedSurface } from './resumeDraftHolder';
import { useUnansweredSends, type UnansweredSend } from './unansweredSends';

// Record 17151: a message whose answer never came went without a word once its
// chat was left. What was sent waits here under the rules of unansweredSends.ts,
// for this person, chat and role. The next time the chat opens, the words are
// in the field again with the page's own "not confirmed" line. The key goes
// with them, so a message that was stored after all is not stored twice.

/** One message as it was sent. `draft` is what the page needs to put it back. */
export type SentMessage<D> = {
  body: string;
  /** What the key stands for: the same intent is the same message. */
  intent: string;
  key: string | null;
  /** The newest message on screen when it was sent ('' for none): a later one with the same words is this one. */
  after: string;
  draft: D;
  /** The server took it without its key: sent again it could be a second message. */
  keyless?: boolean;
  /** The same words that went as other messages, for a later visit to tell them apart. */
  besides?: readonly SentMessage<D>[];
  /** Refused after the chat was left: the page's reason. Nothing was stored. */
  refused?: string;
};
export type SentRow<D> = UnansweredSend<SentMessage<D>>;

export type SendKeys = OperationKeys & { carry(intent: string, key: string): void };
/** Operation keys that can take over the key of an earlier visit. */
export function createSendKeys(randomUUID: () => string): SendKeys {
  let next: string | null = null;
  const keys = createOperationKeys(() => {
    const key = next ?? randomUUID();
    next = null;
    return key;
  }, { maxAgeMs: Infinity });
  return { ...keys, carry(intent, key) {
    if (keys.pending(intent) !== null) return;
    next = key;
    keys.keyFor(intent);
  } };
}

/** Whether `at` is later than the newest message known at the send. */
export const sentAfter = (at: string | null | undefined, after: string): boolean => (
  Boolean(at) && (!after || Date.parse(at!) > Date.parse(after)));

export function useUnansweredMessages<D>({ item, role = 'worn', field, read, writable, words, arrived, keysOf, giveBack, onArrived, onArrivedAside, gone, onGone }: {
  item: string | null;
  role?: 'worn' | 'every';
  /** What stands in the message field. */
  field: string;
  /** The chat was read for this visit, and nothing else is about to fill the field. */
  read: boolean;
  /** The field is there and takes a message. */
  writable: boolean;
  words: ReturnType<typeof useSentWords>;
  /** Whether the chat as read holds the message; null while that is still being read. `others`: the same words sent as other messages. */
  arrived: (sent: SentMessage<D>, others: readonly SentMessage<D>[]) => boolean | null;
  /** The page's keys that the message's own belongs to. */
  keysOf: (sent: SentMessage<D>) => SendKeys;
  giveBack: (sent: SentMessage<D>) => void;
  /** The message in the field turned out to be stored. `open`: others with the same words, sent from the field too, that are not. */
  onArrived: (sent: SentMessage<D>, open: readonly SentMessage<D>[]) => void;
  /** The same, when other words stand in the field by now: they stay. */
  onArrivedAside?: (sent: SentMessage<D>) => void;
  /** Why it cannot go again from here, as the line that says so (what it answers is gone): then it is there to copy. */
  gone?: (sent: SentMessage<D>) => NativeUiKey | null;
  /** The message in the field cannot go again: the page empties the field. */
  onGone?: () => void;
}) {
  const place = conversationPlace(useApp(), item, role);
  const sends = useUnansweredSends(sentMessagesSurface as RetainedSurface<readonly SentRow<D>[]>, place ?? '', 'member-organization', { overCheck: true });
  // Sent in this visit: the page that sent them says so itself.
  const sentHere = useRef(new Set<string>());
  // Everything sent in this visit, however it ended.
  const tried = useRef<SentMessage<D>[]>([]);
  // Sent from the field, or put back into it, for the words that stand there now.
  const inField = useRef(new Map<string, SentMessage<D>>());
  // Waiting for an answer in this visit.
  const going = useRef(new Set<string>());
  // Cannot go back into the field of this visit: shown to copy.
  const toCopy = useRef(new Set<string>());
  // Named on the page in this visit.
  const named = useRef(new Set<string>());
  const mounted = useRef(true);
  // Something stood in the field in this visit. From then on a message is named
  // and waits for Put it back: right after another send it would look like that one.
  const used = useRef(false);
  // Half-written words come back in the first effects; they go first.
  const [opened, setOpened] = useState(false);
  // A message of an earlier visit is shown with the page: nobody reads further up yet.
  const opening = useRef(false);
  const openedWith = useRef(false);
  // A message that was sent in this visit, and whether the page showed what became of it.
  const own = useRef<'none' | 'pressed' | 'shown'>('none');
  useEffect(() => { mounted.current = true; setOpened(true); return () => { mounted.current = false; }; }, []);

  const text = field.trim();
  const all = place === null ? [] : [...sends.sending, ...sends.unanswered];
  const others = (sent: SentMessage<D>) => [...sent.besides ?? [], ...all.flatMap((row) => (row.sent.refused ? [] : [row.sent])), ...tried.current]
    .filter((other) => other.body === sent.body && other.intent !== sent.intent);
  // The sending page waits for its own answer.
  const found = new Map(all.map((row) => [row.id, row.sent.refused ? row.sent.body === text
    : read && !(row.state === 'sending' && sentHere.current.has(row.id)) && arrived(row.sent, others(row.sent))]));
  const settled = all.filter((row) => found.get(row.id) === true);
  // The chat shows its words, and in a moment whether they are this message: until then it says nothing.
  const unsure = (row: SentRow<D>) => found.get(row.id) === null;
  // One that is named already stays named meanwhile: gone and back, it would move the page again (SendWarning).
  const heldBack = (row: SentRow<D>) => unsure(row) && !named.current.has(row.id);
  const waiting = sends.unanswered.filter((row) => all.includes(row) && !settled.includes(row));
  // After a refused account reading what was sent is out of sight, and still
  // the same message when it goes again in this visit.
  const unseen = (intent: string): SentRow<D> | null => (
    sends.kept().find((row) => row.state === 'unanswered' && !row.sent.refused && row.sent.intent === intent && sentHere.current.has(row.id)) ?? null);
  const goneLine = (row: SentRow<D>) => gone?.(row.sent) ?? null;
  const next = opened && read && writable && !text && !used.current ? waiting.find((row) => !unsure(row) && !sentHere.current.has(row.id) && !toCopy.current.has(row.id) && !goneLine(row)) : undefined;
  // Over for good: the same words written later are a new message.
  const end = (id: string, sent: SentMessage<D>) => { sends.forget(id); keysOf(sent).settle(sent.intent); };
  const putBack = (row: SentRow<D>) => {
    own.current = 'none';
    sentHere.current.add(row.id);
    if (row.sent.refused) sends.forget(row.id);
    else {
      inField.current.set(row.id, row.sent);
      if (row.sent.key) keysOf(row.sent).carry(row.sent.intent, row.sent.key);
      words.adopt(row.sent.body);
    }
    giveBack(row.sent);
  };
  const earlier = read && [...waiting, ...sends.sending].some((row) => all.includes(row) && !settled.includes(row) && !unsure(row) && !sentHere.current.has(row.id));
  const rows = [...sends.sending.filter((row) => all.includes(row) && !settled.includes(row) && !heldBack(row) && !sentHere.current.has(row.id)),
    ...waiting.filter((row) => row !== next && !heldBack(row) && !(writable && inField.current.has(row.id) && row.sent.body === text))];
  // After every render: each step takes away what it acted on, so it ends by itself.
  useEffect(() => {
    if (earlier && !openedWith.current) { openedWith.current = true; opening.current = true; }
    // Not before the chat was read: the page still says Loading then, and names nothing.
    if (read) for (const row of rows) named.current.add(row.id);
    if (text) used.current = true;
    for (const row of settled) {
      end(row.id, row.sent);
      if (!inField.current.delete(row.id)) continue;
      if (row.sent.body !== text) onArrivedAside?.(row.sent);
      else onArrived(row.sent, all.filter((other) => inField.current.has(other.id) && !settled.includes(other) && other.sent.body === text).map((other) => other.sent));
    }
    if (next) putBack(next);
    const stuck = text ? waiting.find((row) => inField.current.has(row.id) && !going.current.has(row.id) && row.sent.body === text && goneLine(row)) : undefined;
    if (stuck) { inField.current.delete(stuck.id); onGone?.(); }
  });

  return {
    /** Waits with `sent` until the answer of `work` is known, also after the chat was left. */
    during: async <R>(sent: SentMessage<D>, work: () => Promise<R>, refused: (error: unknown) => boolean = () => false, reason: (error: unknown) => string = () => 'failed'): Promise<R> => {
      own.current = 'pressed';
      const again = waiting.find((row) => row.sent.intent === sent.intent) ?? unseen(sent.intent);
      // The first try may be stored without its key, whatever becomes of this one.
      if (again?.sent.keyless) sent.keyless = true;
      // What ends before this one is known still counts when the chat opens again.
      const beside = (one: SentMessage<D>, more: readonly SentMessage<D>[]) => [...new Map([...one.besides ?? [], ...more].map((other) => [other.intent, { ...other, besides: undefined }])).values()];
      for (const row of all) if (row.sent.body === sent.body && row.sent.intent !== sent.intent) sends.note(row.id, { besides: beside(row.sent, [sent]) });
      sent.besides = beside(again?.sent ?? sent, others(sent));
      tried.current.push(sent);
      const entry = sends.entryFor(sent, again);
      sentHere.current.add(entry.id); inField.current.set(entry.id, sent); going.current.add(entry.id);
      const result = await sends.during(entry, work, {
        error: (error) => sendWasRefused(error, refused),
        // On the page a refusal keeps the words in the field. After it was left they wait here.
        refused: (error) => (mounted.current ? null : { ...sent, refused: reason(error) }),
      }, again).finally(() => { going.current.delete(entry.id); });
      // The draft is over. An earlier message it began with is named on its own.
      inField.current.clear();
      return result;
    },
    /** The same message as it was sent before, while nobody knows whether it is stored. */
    before: (intent: string): SentMessage<D> | undefined => (all.find((row) => row.sent.intent === intent && !row.sent.refused) ?? unseen(intent))?.sent,
    /** Whether one of those meant waits for a confirmation or was sent in this visit: that one can be stored without a word, also after Discard. */
    went: (meant: (sent: SentMessage<D>) => boolean): boolean => all.some((row) => !row.sent.refused && meant(row.sent)) || tried.current.some(meant),
    /** The key of a message that was sent before, or a new one. */
    keyFor: (keys: SendKeys, intent: string): string => {
      const before = all.find((row) => row.sent.intent === intent && row.sent.key !== null && !row.sent.refused) ?? unseen(intent);
      if (before?.sent.key) keys.carry(intent, before.sent.key);
      return keys.keyFor(intent);
    },
    /** The person emptied the field or pressed Discard: over for the message that stood there.
     *  One whose words were changed is named above the field, and waits for its own Discard. */
    discard: () => {
      for (const [id, sent] of inField.current) if (!going.current.has(id) && sent.body === text) { inField.current.delete(id); end(id, sent); }
    },
    /** The page put other words into the field: what was sent is still not confirmed. */
    release: () => { inField.current.clear(); },
    /** What the field holds cannot be sent from here (the post it answers is gone): to copy from now on. */
    setAside: () => { for (const id of inField.current.keys()) if (!going.current.has(id)) toCopy.current.add(id); inField.current.clear(); },
    canPutBack: (row: SentRow<D>) => writable && !toCopy.current.has(row.id) && !goneLine(row),
    goneLine,
    forget: (row: SentRow<D>) => end(row.id, row.sent),
    putBack,
    writable,
    fieldFree: !text,
    /** Messages that the field does not show. */
    rows,
    /** True until the page has shown a message of an earlier visit (SendWarning). */
    opening,
    /** What the page says next is about a message sent in this visit (SendWarning). */
    own,
  };
}
export type UnansweredMessagesState<D> = ReturnType<typeof useUnansweredMessages<D>>;
