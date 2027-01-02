import { useEffect, useRef, type RefObject } from 'react';
import { Keyboard, type View } from 'react-native';
import { useRevealAboveKeyboard } from './keyboardRevealContext';
import { OUTCOME_LAYOUT_MS } from './useOutcomeInView';

// A notice that no press on this page asked for: a send of an earlier visit was
// never answered, or its answer came late (record #17130). At the largest text
// the page's title and first buttons fill the screen above it. It comes into
// view once, however often the page is opened while it stands, and only one
// moves the page at a time: the topmost, with the others below it. One that
// comes while the person types or has scrolled down leaves the page alone.
const shown = new WeakSet<object>();
const ONE_AT_A_TIME_MS = 500;
// The pages being moved, each by its own function.
const moving = new WeakSet<object>();

/** `notice`: the same object as long as it is the same notice. `pressed`: it answers a press just made, so it always shows. */
export function useNoticeInView(notice: object | null, pressed = false): RefObject<View | null> {
  const { bringIntoView, atTop } = useRevealAboveKeyboard();
  const line = useRef<View | null>(null);
  const opened = useRef(false);
  useEffect(() => {
    // There already when the page opened: nobody reads further down yet.
    const onOpening = !opened.current;
    opened.current = true;
    if (!notice || shown.has(notice)) return undefined;
    const timer = setTimeout(() => {
      if (moving.has(bringIntoView) || (!pressed && !onOpening && (Keyboard.isVisible() || atTop?.() === false))) return;
      shown.add(notice);
      moving.add(bringIntoView);
      setTimeout(() => { moving.delete(bringIntoView); }, ONE_AT_A_TIME_MS);
      bringIntoView(line.current);
    }, OUTCOME_LAYOUT_MS);
    return () => clearTimeout(timer);
  }, [notice, pressed, bringIntoView, atTop]);
  return line;
}
