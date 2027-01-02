import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { businessRpcProvenance } from '../services/businessWriters';
import { useApp } from '../state/AppProvider';
import {
  defineRetainedSurface, readSheetWords, retainedWordsWait, sheetWordsAreHeld, sheetWordsWait, subscribeResumeDrafts, useRetainedDraftKey, writeSheetWords,
  type RetainedDraftKey,
} from './resumeDraftHolder';
import { isReadRefusal } from './readRefusal';
import { needsStepUp } from './sessionRestriction';
import { provesNothingSent } from './provesNothingSent';
import { provesNothingSaved } from './typedTextStore';
import type { UnansweredSend } from './unansweredSends';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';

// Words typed in a conversation and not sent wait for the person's return: a
// screen that closes (Back, the swipe, Android's Back key) takes its own state
// with it. They live in the draft holder (resumeDraftHolder.ts) under the
// rules of a closed sheet's words: in memory only, for this person in this
// organization and chapter, and gone at a sign-out, another person or place.
type Left = { words: string; screen: object };
const surface = defineRetainedSurface<Left>('conversation-words');
// The same conversation can be open twice (a notification opens it again). It
// has one draft: the words go to the screen opened last, and back to the one
// below when that closes, so they can never be sent from both.
const open = new Set<object>();

/** Messages whose answer never came or is still awaited, and those refused after their chat was left (unansweredMessages.ts). */
export const sentMessagesSurface = defineRetainedSurface<readonly UnansweredSend<{ refused?: string }>[]>('conversation-unanswered');

/** Whether words typed in any conversation or channel and not sent would be lost with the open union. */
export const unsentWordsWait = (): boolean => sheetWordsWait(surface)
  || retainedWordsWait(sentMessagesSurface, (_chat, sends) => sends.some((row) => row.sent.refused));
/** The same for a message that was sent and not confirmed: it would end with the open union, and its warning with it. */
export const unconfirmedMessagesWait = (): boolean => retainedWordsWait(sentMessagesSurface, (_chat, sends) => sends.some((row) => !row.sent.refused));

/** Whether words typed in this channel and not sent wait, whatever post or reply it was opened at (#17403). */
export function channelWordsWait(channelID: string): boolean {
  const here = JSON.stringify(`channel:[${JSON.stringify(channelID)},`).slice(1, -1);
  return retainedWordsWait(surface, (place) => place.startsWith(`["${here}`));
}

/** Which conversation, in which role, something that waits belongs to. */
export function conversationPlace(app: ReturnType<typeof useApp>, item: string | null, role: 'worn' | 'every' = 'worn'): string | null {
  const worn = role === 'every' ? null : [[...app.authorizedRoles ?? []].sort(), app.chosenStaffRole ?? null, app.sampleHat ?? null];
  // A shared demo visit is one visitor's; the next one starts empty.
  return item === null ? null : JSON.stringify([item, app.sharedDemoVisit?.key ?? null, worn]);
}

/**
 * Keeps `words` for `item` and gives them, through `restore`, to the screen
 * that opens it next. `words` null keeps nothing; `restore(null)` empties a
 * screen whose words went elsewhere. Words typed in one role wait for that
 * role and are not shown in another, unless the conversation is the same in
 * `every` role.
 */
export function useLeftWords<T>(item: string | null, words: T | null, restore: (words: T | null) => void, role: 'worn' | 'every' = 'worn'): void {
  const app = useApp();
  const place = conversationPlace(app, item, role);
  // A scope that outlives a change of role: the place says which role is meant.
  const inOrganization = useRetainedDraftKey(app, surface, place ?? '', 'member-organization');
  const key = place === null ? null : inOrganization;
  const [screen] = useState(() => ({}));
  const typed = words === null ? null : JSON.stringify(words);
  const latest = useRef({ key, restore });
  const at = useRef<{ place: string | null; key: RetainedDraftKey<Left> } | null>(null);
  const left = useSyncExternalStore(subscribeResumeDrafts, () => (sheetWordsAreHeld(key) ? readSheetWords(key) : undefined), () => undefined);
  // Tells the next screen, or one below, that the words are free.
  const release = useCallback((from: RetainedDraftKey<Left> | null) => {
    const own = readSheetWords(from);
    if (from && own?.screen === screen) writeSheetWords(from, { words: own.words, screen: {} });
  }, [screen]);
  useEffect(() => { latest.current = { key, restore }; });
  useEffect(() => {
    open.add(screen);
    return () => { open.delete(screen); release(latest.current.key); };
  }, [release, screen]);
  // Every change is written, not only the last one at closing: Back can come
  // while the app checks the session, when nothing can be written.
  useEffect(() => {
    if (left === undefined || key === null) return;
    const before = at.current;
    at.current = { place, key };
    const first = before?.place !== place;
    if (before && first && typed !== null) {
      release(before.key);
      latest.current.restore(null);
      return;
    }
    if (before && !first && before.key.id !== key.id) writeSheetWords(before.key, null);
    const mine = left?.screen === screen;
    if (left && !mine && !first && open.has(left.screen)) { if (typed !== null) latest.current.restore(null); return; }
    if (left && !mine && typed === null) {
      writeSheetWords(key, { words: left.words, screen });
      latest.current.restore(JSON.parse(left.words) as T);
      return;
    }
    if (typed === null) { if (mine) writeSheetWords(key, null); return; }
    if (!mine || left?.words !== typed) writeSheetWords(key, { words: typed, screen });
  }, [key, left, place, release, screen, typed]);
}

// A gateway can answer with a database's code after the write landed.
function gatewayFault(error: unknown): boolean {
  const status = (error as { status?: unknown } | null | undefined)?.status ?? businessRpcProvenance(error)?.httpStatus;
  return typeof status === 'number' && (status === 0 || status >= 500);
}

/** Whether the answer to a send proves that nothing was saved. `refused` names a page's own failures that prove it. */
export function sendWasRefused(error: unknown, refused: (error: unknown) => boolean = () => false): boolean {
  // A failed look at the session never got a client, so nothing left the phone.
  if (error instanceof WriterSessionChanged) return provesNothingSent(error);
  return needsStepUp(error) || provesNothingSaved(error) || (!gatewayFault(error) && (isReadRefusal(error) || refused(error)));
}

type SendState = 'going' | 'unanswered' | 'saved';
type Send = { state: SendState };

/**
 * Which words were sent, so they never wait as unsent: from the moment a send
 * starts, and after one that ended without an answer. Only an answer that
 * proves nothing was saved makes them unsent again.
 */
export function useSentWords(typed: string) {
  const [sends, setSends] = useState<ReadonlyMap<string, Send>>(new Map());
  const latest = useRef(sends);
  const put = useCallback((change: (next: Map<string, Send>) => void) => {
    const next = new Map(latest.current);
    change(next);
    latest.current = next;
    setSends(next);
  }, []);
  const text = typed.trim();
  // The field can show saved words for a moment. Once it has let go of them,
  // the same words typed again are new.
  useEffect(() => {
    const over = [...sends].filter(([body, { state }]) => state === 'saved' && body !== text);
    if (over.length) put((next) => { for (const [body] of over) next.delete(body); });
  }, [put, sends, text]);
  const during = useCallback(async <R>(body: string, work: () => Promise<R>, refused: (error: unknown) => boolean = () => false): Promise<R> => {
    const own: Send = { state: 'going' };
    const sent = body.trim();
    // A refused second try says nothing about the first one.
    const again = latest.current.get(sent)?.state === 'unanswered';
    const settle = (state: SendState | null) => {
      if (latest.current.get(sent) === own) put((next) => { if (state) next.set(sent, { state }); else next.delete(sent); });
    };
    put((next) => { next.set(sent, own); });
    try {
      const result = await work();
      settle('saved');
      return result;
    } catch (error) {
      const unsaved = sendWasRefused(error, refused);
      settle(unsaved && !again ? null : 'unanswered');
      throw error;
    }
  }, [put]);
  // The person emptied the field, or a later read showed the message: the same
  // words written again are a new message. Returns the settled texts retired.
  const forget = useCallback((): ReadonlySet<string> => {
    const retired = new Set<string>();
    for (const [body, { state }] of latest.current) if (state !== 'going') retired.add(body);
    if (retired.size) put((next) => { for (const body of retired) next.delete(body); });
    return retired;
  }, [put]);
  // Words an earlier visit sent without an answer stand in the field again.
  const adopt = useCallback((body: string) => put((next) => { next.set(body.trim(), { state: 'unanswered' }); }), [put]);
  const wasSent = (body: string) => sends.has(body.trim());
  return { during, forget, adopt, wasSent, unsent: text !== '' && !wasSent(text) };
}
