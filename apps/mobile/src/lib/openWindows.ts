import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

// #16082. A page is mounted again when the text size changes (fontScaleRelayout.ts).
// A window drawn inside it was taken away and asked for again in the same
// moment: an iPhone refuses the second, and no window came up on any page until
// a restart. So the page waits until its windows have closed. The content of
// the window in front is mounted again at once, inside the open window.

/** Longer than the gap in which one window hands over to the next (useSheetTurn.ts). */
export const WINDOWS_SETTLE_MS = 1_000;

/** The windows that are up, the one in front last. */
const up: object[] = [];
const listeners = new Set<() => void>();
let settling: ReturnType<typeof setTimeout> | undefined;

const tell = () => listeners.forEach((listener) => listener());
function closed(window: object) {
  up.splice(up.indexOf(window), 1);
  clearTimeout(settling);
  settling = setTimeout(() => { settling = undefined; tell(); }, WINDOWS_SETTLE_MS);
  tell();
}

/** Every window of the app says here while it is up (components/AdaptiveModal.tsx). */
export function useOpenWindow(visible: boolean): object {
  const me = useRef<object>({}).current;
  useLayoutEffect(() => {
    if (!visible || Platform.OS !== 'ios') return undefined;
    up.push(me); tell();
    return () => closed(me);
  }, [visible, me]);
  return me;
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** `next`, but while a window is up over the page, or over `window`, the value from before. */
export function useOnceWindowsClosed<T>(next: T, window?: object): T {
  const waits = useSyncExternalStore(subscribe, () => settling !== undefined || (up.length > 0 && up.at(-1) !== window), () => false);
  const [held, setHeld] = useState(next);
  if (!waits && held !== next) setHeld(next);
  return waits ? held : next;
}
