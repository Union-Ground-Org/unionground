import { useCallback, useLayoutEffect, useRef } from 'react';
import { useApp } from '../state/AppProvider';
import { duringTypedSend, joinTypedText, takeTypedText } from './typedTextStore';

// #15526: joins a form to the words a password sign-in keeps (typedTextStore.ts).
// `key` names the record the words are for; null joins nothing. `read` gives
// what is typed now, null for nothing, and `restore` puts it into the form that
// has just opened. The function it returns runs a send of those words.
export type TypedSend<T> = <R>(sent: (text: T) => boolean, work: () => Promise<R>, refused?: (error: unknown) => boolean) => Promise<R>;
export function useStepUpText<T>(key: string | null, read: () => T | null, restore: (text: T) => void): TypedSend<T> {
  const { mode, session, organizationID, sampleHat, storeDemo } = useApp();
  const latest = useRef({ read, restore });
  useLayoutEffect(() => { latest.current = { read, restore }; });
  // A demo is a shared person: nothing typed there is kept.
  const userID = mode === 'authenticated' && !sampleHat && !storeDemo ? session?.user?.id ?? null : null;
  const joined = key && userID && organizationID ? key : null;
  useLayoutEffect(() => {
    if (!joined || !userID || !organizationID) return undefined;
    const kept = takeTypedText(joined, userID, organizationID);
    const leave = joinTypedText(joined, { userID, organizationID, read: () => latest.current.read() });
    if (kept !== undefined) latest.current.restore(kept as T);
    return leave;
  }, [joined, userID, organizationID]);
  return useCallback((sent, work, refused) => (joined ? duringTypedSend(joined, sent, work, refused, latest) : work()), [joined]);
}
