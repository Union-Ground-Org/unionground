import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useApp } from '../state/AppProvider';
import { useClosedSheetWords } from './closedSheetWords';
import type { ResumeScopeKind, RetainedSurface } from './resumeDraftHolder';

/** What a form keeps: its fields, and the send they are in, if any. */
export type FormWords<T> = { form: T; sending?: object };
type Next<T> = ((form: T) => T) | null;
/** Ends the send it was given for: null when it was saved, else what the form is now. `result` is for the page that shows the form by then. */
export type EndSend<T, R = never> = (next: Next<T>, result?: R) => void;

// How each send ended. A send can end while its place cannot be written (a
// refused or missing read): the form that is seen next then applies it.
const ended = new WeakMap<object, { next: unknown; result: unknown }>();

/**
 * What a person typed in a form on a page, kept when the page goes (Back, the
 * swipe, Android's Back key, a session check that draws the page again). The
 * fields are the form's state here, in the holder the closed sheets use
 * (closedSheetWords.ts): memory only, for one person in one place and, by
 * `item`, for one record.
 *
 * A send is part of that state. It can end after the page went, so whoever
 * comes back meanwhile finds the form still sending, never as unsent, and it
 * settles there. `endedElsewhere` runs when a send that an earlier visit began
 * has ended on this one, with the result that send gave.
 *
 * `written` says whether there is anything to keep once the page goes; until
 * then every choice stays. It and `blank` must not change between renders.
 */
export function useFormWords<T extends object, R = never>(surface: RetainedSurface<FormWords<T>>, item: string, scope: ResumeScopeKind,
  blank: T, written: (form: T) => boolean, endedElsewhere?: (result: R | undefined) => void) {
  // A shared demo visit is one visitor's; the next one starts empty.
  const visit = useApp().sharedDemoVisit?.key;
  const [words, change] = useClosedSheetWords(surface, visit ? `${item}@${visit}` : item, scope);
  // Only when the page goes: a session check under an open page changes `change`.
  const leave = useRef(change);
  useEffect(() => { leave.current = change; });
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      leave.current((now) => (now && !now.sending && !written(now.form) ? null : now));
    };
  }, [written]);

  const edit = useCallback((patch: Partial<T>) => {
    change((now) => (now?.sending ? now : { form: { ...(now?.form ?? blank), ...patch } }));
  }, [change, blank]);

  // Decides by the form as it stands when this runs, not as it was drawn: a
  // slow answer from elsewhere must not judge by an old copy (#15752).
  const revise = useCallback((next: (form: T) => T) => {
    change((now) => {
      if (!now || now.sending) return now;
      const form = next(now.form);
      return form === now.form ? now : { form };
    });
  }, [change]);

  const sending = words?.sending;
  const own = useRef<object | null>(null);
  // A second press in the same turn, before the first one is drawn.
  const pressed = useRef(false);
  const begin = useCallback((patch: Partial<T> = {}): EndSend<T, R> | null => {
    if (pressed.current || sending) return null;
    const send = {};
    pressed.current = true;
    own.current = send;
    change((now) => ({ form: { ...(now?.form ?? blank), ...patch }, sending: send }));
    return (next, result) => {
      pressed.current = false;
      ended.set(send, { next, result });
      change((now) => (now?.sending === send ? settled(now.form, next, gone.current ? written : null) : now));
    };
  }, [change, blank, sending, written]);
  // After every render: the end of a send changes nothing here that could be named.
  useLayoutEffect(() => {
    const end = sending && ended.get(sending);
    if (end) change((now) => (now?.sending === sending ? settled(now.form, end.next as Next<T>, null) : now));
  });

  const elsewhere = useRef(endedElsewhere);
  useEffect(() => { elsewhere.current = endedElsewhere; });
  const before = useRef(sending);
  useEffect(() => {
    const send = before.current;
    before.current = sending;
    if (send && !sending && send !== own.current) elsewhere.current?.(ended.get(send)?.result as R | undefined);
  }, [sending]);

  return { form: words?.form ?? blank, sending: sending !== undefined, edit, revise, begin };
}

// Once the page is gone, a form with nothing written in it is not kept.
function settled<T>(form: T, next: Next<T>, written: ((form: T) => boolean) | null): FormWords<T> | null {
  const now = next?.(form);
  return now && (!written || written(now)) ? { form: now } : null;
}

/** Lets go of words that a fresh read shows were saved after all, though the answer was lost. */
export function useSavedAfterAll<T, R>(begin: () => EndSend<T, R> | null, saved: boolean): void {
  useEffect(() => { if (saved) begin()?.(null); }, [saved, begin]);
}
