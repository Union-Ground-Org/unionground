import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useWindowDimensions, type LayoutChangeEvent, type NativeSyntheticEvent, type TextLayoutEventData } from 'react-native';

import { grownSize, useTextScale } from '../lib/textScale';
import { textOfChildren, wordFitMultiplier, type WordFitFace } from '../lib/wordFit';

export type WordFitMetrics = { fontSize: number; lineHeight?: number };

/**
 * Where the fit reads its line's width.
 * - `layout`: every layout of the text (Body and Heading, which span their
 *   column, so their width is the line's whatever their size).
 * - `wrapped`: only a layout whose text wrapped. BUG-UNIONGROUND-NATIVE-WORDS-
 *   BREAK-MID-WORD-AT-LARGEST-TEXT-20261213 (#14316): a Button's label sits
 *   in a row only as wide as its words. Both platforms report a text that fits
 *   on one line at its own width (iOS RCTTextLayoutManager's used rect, Android
 *   TextLayoutManager's min of the desired and the available width) and a
 *   wrapped text at the full width it was given. Read from every layout, the
 *   capped label's own narrower width lowered the cap again, layout after
 *   layout, until the label stood at the unscaled size, as the sheet title did
 *   before #13756. A wrapped layout gives the line itself, so the cap holds
 *   between them, and a line that narrows (a check drawn beside a chosen label)
 *   wraps the label and is read again. A line that widens cannot be seen from a
 *   capped label on one line, so the reading is dropped whenever the words, the
 *   system text size or `slot` (what the caller draws beside the text) change,
 *   and the label is laid out again at the system size. Neither platform sends
 *   onLayout for a frame that did not change (a wrapped label renamed in place,
 *   "North Team" to "Longmeadow", keeps the line's width), so the text is
 *   mounted afresh under `remountKey` and reports its layout again (ledger 1804).
 * - `flow`: any text at a larger text size that did not ask for a fit (the
 *   shared Text, Text.tsx). It may stand in a row or a pill, so only a wrapped
 *   layout is read, as for `wrapped`; but the reading outlives a change of
 *   words and the text is never mounted again, which would take the screen
 *   reader's place away. Its column may follow its own size (a message bubble,
 *   a keyword beside a button that gives way too), so a width is read only from
 *   the text at its full size, never from a text already made smaller: the
 *   size changes once, and cannot swing between two sizes. Lines a person
 *   typed do not count as wrapping. The window's width starts it afresh. The
 *   price: a column that narrows while its text is fitted is not read again.
 */
export type WordFitLine = 'layout' | 'wrapped' | 'flow';

/**
 * How far a fit nobody asked for may lower a text the phone draws at `drawnSize`:
 * to half of that, or to 22 points where half is more. One long address in a
 * paragraph must not bring the whole paragraph back to the ordinary size: past
 * this the address breaks instead.
 */
export function leastFlowSize(drawnSize: number): number {
  return Math.min(22, drawnSize / 2);
}

// Body and Heading's opt-in word fit (src/lib/wordFit.ts): the line's width
// comes from the text's own layout, and the cap follows it.
//
// BUG-UG-NATIVE-GUIDE-BULLET-CLIPPED-AT-LARGEST-TEXT-IOS-20261103: the
// cap used to travel as maxFontSizeMultiplier, which React Native's text
// measure cache leaves out of its key (areTextAttributesEquivalentLayoutWise
// in TextMeasureCache.h). A bullet could reuse a height measured under another
// cap and be drawn at the full size one pixel short: "• Take member requests
// and reply to them." ended at "and reply to t" with "hem." never drawn. A
// text that needs no cap now carries nothing that changes its size, and a
// capped text is drawn at explicit, already-scaled sizes, which the cache
// does key on.
export function useWordFit(enabled: boolean, children: ReactNode, metrics: WordFitMetrics, face: WordFitFace = 'body', line: WordFitLine = 'layout', slot = '', widestWord?: number): {
  onLayout?: (event: LayoutChangeEvent) => void;
  onTextLayout?: (event: NativeSyntheticEvent<TextLayoutEventData>) => void;
  /** 'wrapped': the key the measured text takes, so new measurement inputs mount it afresh. */
  remountKey?: string;
  allowFontScaling?: false;
  style?: WordFitMetrics;
} {
  const fontScale = useTextScale();
  const windowWidth = useWindowDimensions().width;
  const [lineWidth, setLineWidth] = useState(0);
  // `wrapped`: the latest layout of each kind, in whichever order the two events arrive.
  const latest = useRef({ width: 0, wrapped: false });
  // 'wrapped': what the reading was taken for. When it changes the reading is
  // stale (#14316 r1: Coordinator kept the cap of its checked line after the
  // check moved to Steward), so it is dropped during this render.
  const text = textOfChildren(children);
  const measuredFor = line === 'flow' ? `${fontScale}\u0000${windowWidth}` : `${text}\u0000${fontScale}\u0000${slot}`;
  const [readingFor, setReadingFor] = useState(measuredFor);
  if (line !== 'layout' && readingFor !== measuredFor) {
    setReadingFor(measuredFor);
    setLineWidth(0);
  }
  // ActionRow measures individual words at the reader's size. A phrase can
  // wrap between them without needing the estimated cap. Leave a point for
  // rounding, and keep fitting whenever the measured word is too wide.
  const measuredFit = widestWord !== undefined && widestWord > 0 && widestWord + 1 <= lineWidth;
  const cap = measuredFit ? undefined : wordFitMultiplier(text, metrics.fontSize, lineWidth, face);
  // Android 14 grows a large text less than its scale says, so a flow fit is compared with the size really drawn.
  const drawnSize = line === 'flow' ? grownSize(metrics.fontSize, fontScale) : 0;
  const fitted = (cap ?? 0) * metrics.fontSize;
  const applies = line === 'flow' ? fitted < drawnSize && fitted >= leastFlowSize(drawnSize) : cap !== undefined && cap < fontScale;
  const drawnCap = enabled && cap !== undefined && applies ? cap : 0;
  const reads = line !== 'flow' || drawnCap === 0;
  const typedLines = line === 'flow' ? text.split('\n').length : 1;
  // Each layout's two events pair only with each other: when the reading is
  // dropped or the label is drawn at another size, the next layout starts from
  // nothing, so an old wrapped flag never pairs with a new width.
  useLayoutEffect(() => { latest.current = { width: 0, wrapped: false }; }, [measuredFor, drawnCap]);
  const settle = useCallback(() => {
    if (reads && latest.current.wrapped && latest.current.width > 0) setLineWidth(latest.current.width);
  }, [reads]);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    if (line === 'layout') { setLineWidth(width); return; }
    latest.current.width = width;
    settle();
  }, [line, settle]);
  const onTextLayout = useCallback((event: NativeSyntheticEvent<TextLayoutEventData>) => {
    latest.current.wrapped = event.nativeEvent.lines.length > typedLines;
    settle();
  }, [settle, typedLines]);
  if (!enabled) return {};
  const measure = line === 'wrapped' ? { onLayout, onTextLayout, remountKey: measuredFor } : line === 'flow' ? { onLayout, onTextLayout } : { onLayout };
  if (!drawnCap) return measure;
  return {
    ...measure,
    allowFontScaling: false,
    style: { fontSize: metrics.fontSize * drawnCap, ...(metrics.lineHeight === undefined ? {} : { lineHeight: metrics.lineHeight * drawnCap }) },
  };
}
