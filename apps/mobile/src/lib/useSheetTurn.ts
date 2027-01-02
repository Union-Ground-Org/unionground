import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { AppCoverContext } from './appCover';

/** Longer than any window here takes to leave, for one that cannot report it. */
export const SHEET_GONE_LIMIT_MS = 600;
/** A window that has not appeared by then is not coming. */
export const SHEET_SHOWN_LIMIT_MS = 4_000;

/**
 * Says when a window the page asked for never came up (#16015). A phone can
 * refuse one and says nothing. The window calls the returned function once it
 * is up; if it never does, `onNotShown` runs once, so the page can put its
 * state back and tell the person. While the page lies under another one
 * (`inUse` false) nobody waits, and the wait starts anew when it is back. The
 * same under the app lock, which holds every new window back until Unlock
 * (components/AdaptiveModal.tsx): that window is late, not refused.
 */
export function useNotShown<K extends string>(asked: K | null, onNotShown: (key: K) => void, inUse = true): () => void {
  const held = useContext(AppCoverContext) !== 'none';
  const notShownRef = useRef(onNotShown);
  notShownRef.current = onNotShown;
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const up = useRef(false);
  // Before any window can report, so a prompt one still stops this clock.
  useLayoutEffect(() => { up.current = false; }, [asked]);
  useLayoutEffect(() => {
    if (asked === null || !inUse || held || up.current) return undefined;
    waiting.current = setTimeout(() => notShownRef.current(asked), SHEET_SHOWN_LIMIT_MS);
    return () => clearTimeout(waiting.current);
  }, [asked, inUse, held]);
  return useCallback(() => { up.current = true; clearTimeout(waiting.current); }, []);
}

/**
 * One window after another over the same page (#16015). An iPhone refuses a
 * window that is asked for while another one is still up or leaving, says
 * nothing, and React Native does not ask again: the first window closes and
 * nothing opens. So the next one waits here until the last one has gone.
 *
 * `wanted` is the window the page asks for; draw only `showing`. The leaving
 * window calls `gone`, and each window calls `shown` once it is up. Android
 * shows windows over one another and changes in the same press, as before.
 */
export function useSheetTurn<K extends string>(wanted: K | null, onNotShown: (key: K) => void, inUse = true): { showing: K | null; gone: () => void; shown: () => void } {
  const [last, setLast] = useState(wanted);
  // Kept until it reports, so a page that asks for the leaving window again
  // waits as well: an iPhone refuses that one too.
  const [leaving, setLeaving] = useState(false);
  if (Platform.OS === 'ios' && !leaving && last !== null && last !== wanted) setLeaving(true);
  const showing = Platform.OS !== 'ios' || last === null || (!leaving && last === wanted) ? wanted : null;
  const gone = useCallback(() => { setLeaving(false); setLast(null); }, []);
  // Only a window that was drawn has to leave.
  useLayoutEffect(() => { if (last === null && showing !== null) setLast(showing); }, [last, showing]);
  useEffect(() => {
    if (!leaving) return undefined;
    const limit = setTimeout(gone, SHEET_GONE_LIMIT_MS);
    return () => clearTimeout(limit);
  }, [leaving, gone]);
  // It never came up, so nothing has to leave before the next one.
  const shown = useNotShown(showing, (key) => { setLast(null); onNotShown(key); }, inUse);
  return { showing, gone, shown };
}
