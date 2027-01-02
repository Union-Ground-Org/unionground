import { useEffect, useMemo, useRef, type PropsWithChildren, type RefObject } from 'react';
import { Keyboard, type ScrollView } from 'react-native';

import { minimumTouchTarget, spacing } from '../theme/tokens';
import { RevealContext, type KeyboardReveal, type RevealTarget } from './keyboardRevealContext';
import { bringIntoViewOffset } from './ScreenKeyboardReveal';

// A11Y-UNIONGROUND-PHONE-SHEETS-FIXED-BUTTONS-LEAVE-NO-ROOM-AT-LARGE-TEXT-20261224
// (#15926): the shared BottomSheet rides above the keyboard, so its body gets
// shorter when the keyboard arrives. Android then moves the field that is
// typed in back into the body by itself. The iPhone does not, so a field low
// in the form stayed under the body's edge and was typed blind. The sheet
// offers its fields the same call a page does (Text.tsx), and moves its body
// just far enough. A block that a card names for its page (its buttons with
// it, keyboardRevealBlocks) stays the page's: here only the field moves.

/** Clear space kept beside a field that had to move. */
export const SHEET_FIELD_MARGIN = spacing.sm;

/** The focus a tap gives comes this soon after it; one that comes later has no tap (a screen reader, a keyboard's Next). */
const TAP_TO_FOCUS_MS = 1_500;

/**
 * What the person's hand does on the sheet's body. A body that moves under a
 * finger costs the press: React Native then gives the touch to the scroll view
 * (#17026 on an iPhone 16e: the first tap on Log contact was lost). The phone
 * can report its keyboard again at any time, also at that touch.
 */
export type SheetHand = {
  /** A finger is on the body. */
  down: boolean;
  /** The person moved the body away from the field, and has not gone back to it. */
  away: boolean;
  /** Runs when the last finger has left the body. */
  lifted: (() => void) | null;
};
export const restingHand = (): SheetHand => ({ down: false, away: false, lifted: null });

type Span = { top: number; bottom: number };

/**
 * The body's new scroll offset, or null when the field may stay where it is.
 * A field taller than the body cannot be shown whole, and the iPhone does not
 * follow its caret: a line it grew by moves the body by that line, and else
 * the caret's place below the field's top (`caret`) says which part to show.
 * When that is not known, a tall field stays as long as it fills half the body.
 */
export function sheetFieldOffset(field: Span, body: Span, offset: number, caret: number | null, grownBy: number, spareLine = 0): number | null {
  const height = field.bottom - field.top;
  const room = body.bottom - body.top;
  let part = field;
  if (height > room) {
    if (grownBy > 0) {
      const hidden = field.bottom + SHEET_FIELD_MARGIN - body.bottom;
      return hidden > 0 ? offset + Math.min(grownBy, hidden) : null;
    }
    if (caret === null) {
      if (field.top <= body.bottom - room / 2 && field.bottom >= body.top + room / 2) return null;
      part = field.top > body.top ? { top: field.top, bottom: field.top + room / 2 } : { top: field.bottom - room / 2, bottom: field.bottom };
    } else {
      // A line's room on both sides. Under the last line there is only the spare one.
      const line = field.top + Math.max(0, Math.min(caret, height - spareLine));
      const beside = Math.min(Math.max(spareLine, minimumTouchTarget), room / 2);
      part = { top: Math.max(field.top, line - beside), bottom: Math.min(field.bottom, line + beside) };
    }
  }
  const above = part.top - body.top - SHEET_FIELD_MARGIN;
  if (part.bottom > body.bottom) return above > 0 ? offset + Math.min(part.bottom + SHEET_FIELD_MARGIN - body.bottom, above) : null;
  return part.top < body.top ? Math.max(0, offset + above) : null;
}

type SheetBody = {
  bodyRef: RefObject<ScrollView | null>;
  /** The body's scroll offset, kept by the sheet. */
  offsetRef: RefObject<number>;
};

/** Moves the sheet's body just far enough to show `target`, its top first when it is taller than the body. */
function bringIntoSheet({ bodyRef, offsetRef }: SheetBody, target: RevealTarget | null, then?: () => void) {
  const body = bodyRef.current?.getNativeScrollRef();
  if (!target || !body) {
    then?.();
    return;
  }
  body.measureInWindow((_bx, minTop, _bw, bodyHeight) => {
    target.measureInWindow((_x, top, _width, height) => {
      const next = bringIntoViewOffset({ targetTop: top, targetBottom: top + height, viewportBottom: minTop + bodyHeight, scrollOffset: offsetRef.current, minTop });
      if (next !== null) bodyRef.current?.scrollTo({ y: next, animated: false });
      then?.();
    });
  });
}

/** Android moves the field that is typed in by itself; only the sheet's answers need the body moved. */
export function SheetAnswerReveal({ bodyRef, offsetRef, children }: PropsWithChildren<SheetBody>) {
  const reveal = useMemo<KeyboardReveal>(() => ({
    reveal: () => undefined,
    release: () => undefined,
    bringIntoView: (target, then) => { bringIntoSheet({ bodyRef, offsetRef }, target, then); },
  }), [bodyRef, offsetRef]);
  return <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>;
}

export function SheetFieldReveal({ bodyRef, offsetRef, handRef, wholeTextScale, children }: PropsWithChildren<SheetBody & {
  /** Kept by the sheet from its body's touches and drags. */
  handRef: RefObject<SheetHand>;
  /** The text size, once the buttons end the body and must be reached over a long field. */
  wholeTextScale: number | undefined;
}>) {
  const field = useRef<RevealTarget | null>(null);
  const lastHeight = useRef(0);
  // The tapped line; it moves down with every line that is typed.
  const caret = useRef<number | null>(null);
  const touch = useRef({ below: 0, spareLine: 0, at: -Infinity });
  const reveal = useMemo<KeyboardReveal & { again: () => void }>(() => {
    const again = (grown = false) => {
      const hand = handRef.current;
      // Under a finger the body waits; a wait for the keyboard covers one for a new line.
      if (hand.down) {
        const waiting = hand.lifted;
        hand.lifted = grown && waiting ? waiting : () => { again(grown); };
        return;
      }
      const target = field.current;
      const body = bodyRef.current?.getNativeScrollRef();
      if (!target || !body) return;
      body.measureInWindow((_bx, bodyTop, _bw, bodyHeight) => {
        target.measureInWindow((_x, top, _width, height) => {
          if (field.current !== target) return;
          // The finger came down while the places were measured.
          if (hand.down) { again(grown); return; }
          const grownBy = lastHeight.current > 0 ? height - lastHeight.current : 0;
          if (grown && grownBy === 0) return;
          lastHeight.current = height;
          // Only the field itself brings the body back once the person moved it away.
          if (grownBy !== 0) hand.away = false;
          if (hand.away) return;
          if (caret.current !== null) caret.current += grownBy;
          const next = sheetFieldOffset({ top, bottom: top + height }, { top: bodyTop, bottom: bodyTop + bodyHeight }, offsetRef.current, caret.current, grownBy, touch.current.spareLine);
          if (next !== null) bodyRef.current?.scrollTo({ y: next, animated: false });
        });
      });
    };
    return {
      again,
      wholeTextScale,
      focusField: (target, onFocus) => {
        onFocus();
        field.current = target;
        handRef.current.away = false;
        lastHeight.current = 0;
        caret.current = Date.now() - touch.current.at < TAP_TO_FOCUS_MS ? touch.current.below : null;
        again();
        return true;
      },
      // The field grew by a line. A field that asks without having grown (its
      // cursor came to the end of the text) moves nothing here.
      reveal: (target) => { if (target && target === field.current) again(true); },
      fieldTouched: (below, spareLine, tapped) => {
        touch.current = { below, spareLine, at: Date.now() };
        if (!tapped) return;
        handRef.current.away = false;
        if (field.current) caret.current = below;
      },
      fieldTyped: () => {
        if (!handRef.current.away) return;
        handRef.current.away = false;
        again();
      },
      release: (target) => { if (target === field.current) field.current = null; },
      bringIntoView: (target, then) => { bringIntoSheet({ bodyRef, offsetRef }, target, then); },
    };
  }, [bodyRef, offsetRef, handRef, wholeTextScale]);
  // The body has its new height once the keyboard stands. A suggestion bar or
  // another keyboard changes it again.
  useEffect(() => {
    const heard = [
      Keyboard.addListener('keyboardDidShow', () => { reveal.again(); }),
      Keyboard.addListener('keyboardDidChangeFrame', () => { reveal.again(); }),
    ];
    return () => { for (const listener of heard) listener.remove(); };
  }, [reveal]);
  return <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>;
}
