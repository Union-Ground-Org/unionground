import { useEffect, useState } from 'react';
import { Keyboard, useWindowDimensions } from 'react-native';

import { toolKeyboardTop } from './sideTabTools';

/** The keyboard's top edge in the window while side controls stand beside a page; Infinity with no keyboard. */
export function useToolKeyboardTop(active: boolean): number {
  const { width, height } = useWindowDimensions();
  const [top, setTop] = useState(Infinity);
  useEffect(() => {
    if (!active) return;
    setTop(toolKeyboardTop(Keyboard.metrics?.()));
    const change = Keyboard.addListener('keyboardWillChangeFrame', e => setTop(toolKeyboardTop(e.endCoordinates)));
    const show = Keyboard.addListener('keyboardDidShow', e => setTop(toolKeyboardTop(e.endCoordinates)));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTop(Infinity));
    return () => { change.remove(); show.remove(); hide.remove(); };
  }, [active, width, height]);
  return top;
}
