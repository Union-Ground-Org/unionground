import { createContext, useCallback, useRef, type RefObject } from 'react';
import type { ScrollView, View } from 'react-native';

// REQ-UNIONGROUND-PULSE-CHARTING-REMAINING-20261218 (#14614): a change in a
// long sheet can shorten what stands above the place it was made, and the page
// then jumps to its end. The sheet lends its content a way to bring a part back
// into view; outside a sheet it does nothing.
export type RevealInSheet = (part: View) => void;
export const SheetRevealContext = createContext<RevealInSheet>(() => undefined);

/** Scrolls so `part` starts `top` below the sheet's edge, unless all of it already shows. */
export function useSheetReveal(top: number, animated: boolean) {
  const scroll = useRef<ScrollView>(null), content = useRef<View>(null);
  const reveal = useCallback<RevealInSheet>((part) => {
    const page = content.current, frame = scroll.current?.getNativeScrollRef();
    if (!page || !frame) return;
    frame.measureInWindow((_x, frameTop, _width, frameHeight) => {
      part.measureInWindow((_partX, partTop, _partWidth, partHeight) => {
        if (partTop >= frameTop + top && partTop + partHeight <= frameTop + frameHeight) return;
        part.measureLayout(page, (_left, y) => scroll.current?.scrollTo({ y: Math.max(0, y - top), animated }));
      });
    });
  }, [top, animated]);
  // React Native types innerViewRef as never empty; it is until the sheet mounts.
  return { scroll, content: content as RefObject<View>, reveal };
}
