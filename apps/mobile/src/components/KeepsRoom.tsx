import { useState } from 'react';
import { View, type ViewProps } from 'react-native';

// #16052: what stands below a signature box and gets shorter at the first
// touch, because the line that says why a button waits goes once something is
// drawn. On a page scrolled to its end that moved the box under the finger,
// and the first stroke was saved with a hook. This block keeps the most room
// it has needed, in any language and text size, for as long as it is on screen.
export function KeepsRoom({ style, ...block }: Omit<ViewProps, 'onLayout'>) {
  const [room, setRoom] = useState(0);
  return (
    <View
      {...block}
      onLayout={(event) => { const { height } = event.nativeEvent.layout; setRoom((most) => Math.max(most, height)); }}
      style={[style, { minHeight: room }]}
    />
  );
}
