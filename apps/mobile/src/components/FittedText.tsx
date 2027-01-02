import type { PropsWithChildren } from 'react';
import type { StyleProp, TextStyle } from 'react-native';

import { Text } from './Text';
import { useWordFit, type WordFitLine } from './useWordFit';

// React Native's own size for a text that names none, as these labels draw.
const PLAIN_TEXT = { fontSize: 14, lineHeight: 19 };

// REQ-UNIONGROUND-PULSE-CHARTING-REMAINING-20261218 (#14614): a chart's
// value rows, readout and choices draw in the plain text size, not in Body or
// Button. A meeting's or a workplace's name there grows with the text size
// only while its longest word stays whole, as Body and Button's fitWords do.
// `line` is `layout` for a text that spans its column, `wrapped` for one only
// as wide as its words (useWordFit).
export function FittedText({ children, style, line = 'layout' }: PropsWithChildren<{ style: StyleProp<TextStyle>; line?: WordFitLine }>) {
  const fit = useWordFit(true, children, PLAIN_TEXT, 'body', line);
  return <Text key={fit.remountKey} onLayout={fit.onLayout} onTextLayout={fit.onTextLayout} allowFontScaling={fit.allowFontScaling}
    style={[style, fit.style]}>{children}</Text>;
}
