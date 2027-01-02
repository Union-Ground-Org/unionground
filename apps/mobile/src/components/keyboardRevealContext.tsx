import { createContext, useContext, type PropsWithChildren } from 'react';
import type { View } from 'react-native';

// The page's reveal as its fields see it. It has a file of its own because the
// shared TextInput and Modal read it, and neither needs the scroller that
// answers it (ScreenKeyboardReveal).

// A target may ask to hear whether each lift left it clear of the keyboard
// (#11096: a block that cannot clear docks its actions on the keyboard).
// `whenCovered`: only a target the keyboard really covers moves the page (Android).
// `atEnd`: the person writes at the end of a text, so its last line matters more
// than its first when both do not fit.
// `yields`: does not move a page that is on its way to a field it will give the cursor.
export type RevealTarget = Pick<View, 'measureInWindow'> & { onLift?: (clear: boolean) => void; whenCovered?: boolean; atEnd?: () => boolean; yields?: boolean };
export type RevealAboveKeyboard = (target: RevealTarget | null) => void;
export type KeyboardReveal = {
  // Track this block (a field's focus, or its block's new layout) and lift it.
  reveal: RevealAboveKeyboard;
  // The field blurred: stop tracking, unless another block took over.
  release: (target: RevealTarget | null) => void;
  // #13600: a control outside the block (the bottom bar's Add or New
  // message) brings the block into the page's view, scrolling up or down,
  // then runs `then` (focus its field; the keyboard lift follows as usual).
  bringIntoView: (target: RevealTarget | null, then?: () => void) => void;
  // True only in the scrolling part of a page, never in a sheet, a side panel or a dialog:
  // there the shared Button brings the reason it was pressed for into view.
  page?: boolean;
  // Whether the page stands at its very top.
  atTop?: () => boolean;
  // The shared TextInput's focus on Android: runs the field's own focus
  // handler, and reveals the field itself when that handler named no block.
  // True when the page now tracks the field.
  focusField?: (target: RevealTarget, onFocus: () => void) => boolean;
  // Only the shared sheet on the iPhone (SheetFieldReveal): how far below its
  // top a field is touched, the empty line it keeps under its text, and
  // whether the touch was a tap that is now over.
  fieldTouched?: (below: number, spareLine: number, tapped: boolean) => void;
  // There too: something was typed, so the field matters again.
  fieldTyped?: () => void;
  // There too, at large text, and then the text size: a field of several lines
  // never scrolls inside itself (Text.tsx).
  wholeTextScale?: number;
};

const NO_REVEAL: KeyboardReveal = { reveal: () => undefined, release: () => undefined, bringIntoView: (_target, then) => { then?.(); } };
export const RevealContext = createContext<KeyboardReveal>(NO_REVEAL);

// A sheet over the page: its fields are not the page's, so they never move it.
export function NoKeyboardReveal({ children }: PropsWithChildren) {
  return <RevealContext.Provider value={NO_REVEAL}>{children}</RevealContext.Provider>;
}

// Outside a Screen there is no page to scroll, so the call does nothing.
export function useRevealAboveKeyboard(): KeyboardReveal {
  return useContext(RevealContext);
}
