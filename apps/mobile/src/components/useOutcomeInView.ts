import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import * as ReactNative from 'react-native';

import { useRevealAboveKeyboard } from './keyboardRevealContext';

// A save can change the page above its own outcome: a list grows, a form
// folds (#16114). The line that says what became of the press then stands off
// the screen. The page scrolls just far enough to show the view this ref is
// on, once per outcome, after the change is laid out; it stays where it is
// when that view is on the screen already, and when the person has gone on to
// write in another field meanwhile.
export const OUTCOME_LAYOUT_MS = 60;

// Reads focus state only; never renders TextInput (typeface sweep, #8928).
const focused = () => ('TextInput' in ReactNative ? ReactNative.TextInput.State?.currentlyFocusedInput?.() ?? null : null);

/**
 * `outcome`: a new object or text for each outcome; null while there is none. `busy`: the press is being worked on.
 * `press`: new for each press, for a form that can answer without ever being busy. The field that had focus at the press
 * is not one the person went on to; nor is the field React Native still names after a page was left with its keyboard
 * up (#16457).
 */
export function useOutcomeInView(outcome: unknown, busy = false, press: unknown = null): RefObject<ReactNative.View | null> {
  const { bringIntoView } = useRevealAboveKeyboard();
  const line = useRef<ReactNative.View | null>(null);
  const pressedIn = useRef<ReturnType<typeof focused>>(null);
  // Two effects: the end of `busy` is no press, and must not take a field the person went on to meanwhile.
  useLayoutEffect(() => { if (busy) pressedIn.current = focused(); }, [busy]);
  useLayoutEffect(() => { if (press) pressedIn.current = focused(); }, [press]);
  useEffect(() => {
    if (!outcome || busy) return undefined;
    const timer = setTimeout(() => {
      const now = focused();
      if (now === null || now === pressedIn.current) bringIntoView(line.current);
    }, OUTCOME_LAYOUT_MS);
    return () => clearTimeout(timer);
  }, [outcome, busy, bringIntoView]);
  return line;
}
