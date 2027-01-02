import { useEffect, useRef } from 'react';
import { readRetainedDraft, settleRetainedDraft, withdrawRetainedDraft, type RetainedDraftEntry, type RetainedDraftKey } from './resumeDraftHolder';
import { useRetainedDraft, type Held, type RetainedDraft, type RetainedDraftOptions } from './retainedDraft';
import { provesNothingSent } from './provesNothingSent';
import { useBusinessDraftState } from './useBusinessDraftState';

export { provesNothingSent };

type PendingWords = {
  count: number;
  allRefused: boolean;
  settleWithdrawn: ReturnType<typeof withdrawRetainedDraft>;
};

// #17002: two screens can send the same entry. Its delivery history belongs
// to that exact object, not to a mount or to a key reused by a later draft.
const deliveries = new WeakMap<RetainedDraftEntry<Held<unknown>>, PendingWords>();

function beginSend<T>(entry: RetainedDraftEntry<Held<T>>) {
  const pending = deliveries.get(entry) ?? { count: 0, allRefused: true, settleWithdrawn: null };
  pending.count += 1;
  deliveries.set(entry, pending);
  return { entry, pending };
}

// #16353: words whose send is on its way, was answered with a yes, or ended
// without an answer do not come back when the person leaves or switches to
// another item on the same screen: they would look unsent and could be sent
// twice. Only an answer that proves nothing was saved keeps them, as in
// typedTextStore. Words changed after the send are new words.
// A send still waiting when the person switches items is decided when its
// answer comes: kept after a refusal, dropped otherwise. Leaving the whole
// screen takes out the words that were sent, and only those, so coming back
// before the answer cannot show them as unsent and send them again. A refusal
// then puts them back, but only when nothing newer is held under the same key,
// and not after an earlier send of the same words that got no answer.
export function useSentWords<T>(
  key: RetainedDraftKey<Held<T>> | null,
  options: { settleOnKeyChange?: boolean } = {},
) {
  const { settleOnKeyChange = true } = options;
  const inFlight = useRef(new Set<ReturnType<typeof beginSend<T>>>());
  const unconfirmed = useRef<Set<RetainedDraftEntry<Held<T>>>>(new Set());
  const mounted = useRef(true);
  const keyId = key?.id ?? null;
  const currentKeyId = useRef<string | null>(keyId);
  currentKeyId.current = keyId;
  useEffect(() => {
    if (!settleOnKeyChange || keyId === null) return undefined;
    const held = unconfirmed.current;
    return () => {
      for (const entry of [...held]) {
        if (entry.key.id === keyId) {
          settleRetainedDraft(entry, null);
          held.delete(entry);
        }
      }
    };
  }, [keyId, settleOnKeyChange]);
  useEffect(() => {
    mounted.current = true;
    const held = unconfirmed.current;
    const waiting = inFlight.current;
    return () => {
      mounted.current = false;
      for (const entry of held) settleRetainedDraft(entry, null);
      held.clear();
      for (const { entry, pending } of waiting) pending.settleWithdrawn ??= withdrawRetainedDraft(entry);
    };
  }, []);
  const send = async <R>(work: () => Promise<R>, refused: { answer?: (answer: R) => boolean; error?: (error: unknown) => boolean } = {}): Promise<R> => {
    const entry = readRetainedDraft(key);
    const attempt = entry && beginSend(entry);
    if (attempt) inFlight.current.add(attempt);
    const finish = (wasRefused: boolean) => {
      if (!attempt || !inFlight.current.delete(attempt)) return;
      const { entry, pending } = attempt;
      pending.allRefused &&= wasRefused;
      pending.count -= 1;
      if (pending.count === 0) {
        if (pending.allRefused) deliveries.delete(entry);
        pending.settleWithdrawn?.(pending.allRefused);
      }
      // Only the sending screen owns its cleanup. A refused retry does not
      // retire another screen's receipt, or make those words unsent again.
      if (wasRefused || pending.settleWithdrawn) return;
      if (mounted.current && (!settleOnKeyChange || currentKeyId.current === entry.key.id)) unconfirmed.current.add(entry);
      else {
        unconfirmed.current.delete(entry);
        settleRetainedDraft(entry, null);
      }
    };
    try {
      const answer = await work();
      finish(Boolean(refused.answer?.(answer)));
      return answer;
    } catch (error) {
      finish(provesNothingSent(error, refused.error));
      throw error;
    }
  };
  return Object.assign(send, {
    waiting: () => wordsAreWaiting(key, deliveries),
  });
}

// Words are waiting to be saved or sent: something is held, and it is not what a
// send now carries, has saved, or ended without an answer.
export function wordsAreWaiting<T>(
  key: RetainedDraftKey<Held<T>> | null,
  sent: RetainedDraftEntry<Held<T>> | Pick<ReadonlySet<RetainedDraftEntry<Held<T>>>, 'has'> | null,
): boolean {
  const held = readRetainedDraft(key);
  if (held === null) return false;
  if (sent === null) return true;
  return 'has' in sent ? !sent.has(held) : held !== sent;
}

// Choices that belong to typed words (a type, a person, a date) are kept with
// them and never alone: without words nothing is held, and the choices live
// only as long as the screen. When a refused send brings the words back to a
// reopened form, the choices made there since are newer and stay.
export function useWordsWithChoices<T extends object>(
  { words, ...options }: Omit<RetainedDraftOptions<T>, 'fresh' | 'basis'> & { words: readonly (keyof T)[] },
): RetainedDraft<T> & {
  // A choice the form fills in by itself: it gives way to words that come back.
  suggest(patch: Partial<T>): void;
} {
  const { empty } = options;
  const draft = useRetainedDraft<T>({ ...options, fresh: true });
  const [choices, setChoices] = useBusinessDraftState<{ value: T; picked: Partial<T> }>({ value: empty, picked: {} });
  const typed = (value: T) => words.some((field) => value[field] !== empty[field]);
  const held = draft.shown && typed(draft.value);
  const back = draft.restored ? { ...draft.value, ...choices.picked } : draft.value;
  const value = held ? back : choices.value;
  // Two changes in one press build on each other.
  const live = useRef(value);
  live.current = value;
  const picks = Object.keys(choices.picked).length > 0;
  useEffect(() => {
    if (!held || !picks) return;
    if (draft.restored) draft.set(() => back);
    setChoices((current) => ({ ...current, picked: {} }));
  });
  const change = (patch: Partial<T> | ((value: T) => T), picked: boolean) => {
    const next = typeof patch === 'function' ? patch(live.current) : { ...live.current, ...patch };
    live.current = next;
    const bare = { ...next };
    for (const field of words) bare[field] = empty[field];
    // A change that includes the words is typed text or a cleared form.
    const choice = typeof patch === 'function' || words.some((field) => field in patch) ? null : patch;
    setChoices((current) => ({ value: bare, picked: !choice ? {} : picked ? { ...current.picked, ...choice } : current.picked }));
    if (typed(next)) draft.set(() => next);
    else draft.discard();
  };
  return { ...draft, value, set: (patch) => change(patch, true), suggest: (patch) => change(patch, false) };
}
