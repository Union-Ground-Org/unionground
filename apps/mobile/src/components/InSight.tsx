import { useEffect, useRef, type ReactNode } from 'react';
import { Keyboard, View } from 'react-native';

import { useRevealAboveKeyboard } from './ScreenKeyboardReveal';

// Android lays new rows out late, so the page looks again once it stands still.
const IN_SIGHT_LOOKS_MS: readonly number[] = [50, 500];
const shown = new WeakSet<object>();

/**
 * A failure under a button at the foot of the screen, or an answer out of sight
 * from it, scrolls into view. With the keyboard up its field's block is lifted
 * instead, so nobody's page moves while they type. `once` names the answer: one
 * that was brought into view does not move the page again when it is drawn anew.
 */
export function InSight({ once = null, children }: { once?: object | null; children: ReactNode }) {
  const block = useRef<View>(null);
  const { bringIntoView } = useRevealAboveKeyboard();
  useEffect(() => {
    if (once && shown.has(once)) return undefined;
    const looks = IN_SIGHT_LOOKS_MS.map((wait, index) => setTimeout(() => {
      if (once && index === IN_SIGHT_LOOKS_MS.length - 1) shown.add(once);
      if (!Keyboard.isVisible()) bringIntoView(block.current);
    }, wait));
    return () => looks.forEach(clearTimeout);
  }, [bringIntoView, once]);
  return <View ref={block} collapsable={false}>{children}</View>;
}
