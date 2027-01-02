import { useEffect, useRef, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { useRevealAboveKeyboard } from './keyboardRevealContext';
import { OUTCOME_LAYOUT_MS } from './useOutcomeInView';

// UX-UNIONGROUND-PHONE-ANSWER-BELOW-FIXED-BUTTONS-PEOPLE-AND-NOTICES-20261225:
// a sheet's Save and Create stay under its scrolling body, so what became of
// the press was laid out below the body's edge and the press seemed to do
// nothing. An answer inside this view is brought into the body. A sheet's
// answer follows a press in that sheet, so it also comes while a field still
// holds the keyboard.

/** `answer` is new for each answer, also when the same words come again. Use it inside a BottomSheet. */
export function SheetAnswer({ answer, style, children }: { answer: unknown; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const { bringIntoView } = useRevealAboveKeyboard();
  const show = useRef(bringIntoView);
  show.current = bringIntoView;
  const line = useRef<View>(null);
  useEffect(() => {
    const timer = setTimeout(() => { show.current(line.current); }, OUTCOME_LAYOUT_MS);
    return () => clearTimeout(timer);
  }, [answer]);
  return <View ref={line} collapsable={false} style={style}>{children}</View>;
}
