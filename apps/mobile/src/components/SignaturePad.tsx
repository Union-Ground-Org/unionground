import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Polyline } from 'react-native-svg';

import {
  SIGNATURE_LIMIT,
  appendSignaturePoint,
  beginSignatureStroke,
  finishSignatureStroke,
  signaturePoint,
  type SignatureStrokes,
} from '../lib/signatureStrokes';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { KeepsRoom } from './KeepsRoom';
import { Body, Button } from './ui';

const PEN_WIDTH = 3;
const BORDER_WIDTH = 1;

// Where a point of the 0-1000 grid is drawn along one side of the pad. The
// drawing lies inside the border and half the pen reaches past a point, so a
// stroke along any edge stays whole on screen.
const drawnAt = (value: number, side: number) => PEN_WIDTH / 2 + (value * Math.max(0, side - 2 * BORDER_WIDTH - PEN_WIDTH)) / SIGNATURE_LIMIT;

// REQ-UNIONGROUND-NATIVE-FORMS-FULL-PARITY-WITH-THE-WEBSITE-20261113 (#8699):
// the form signature, drawn with a finger. The page stops scrolling while a
// finger is down (onDrawingChange), and the strokes are kept in the server's
// 0-1000 grid (lib/signatureStrokes) whatever the pad's size on screen. With
// VoiceOver or TalkBack on, a double-tap and hold passes the finger through to
// the pad, which the instructions say in words.
export function SignaturePad({ value, onChange, onDrawingChange, disabled = false, label, instructions, clearLabel, clearReason, waitReason, capLabel, drawnLabel }: {
  value: SignatureStrokes;
  onChange: (next: SignatureStrokes) => void;
  onDrawingChange?: (drawing: boolean) => void;
  disabled?: boolean;
  label: string;
  instructions: string;
  clearLabel: string;
  /** Why Clear is unavailable while nothing is drawn (System B: a disabled button says why). */
  clearReason: string;
  /** Why Clear waits while the form's own write is in flight. */
  waitReason: string;
  capLabel: string;
  /** What a screen reader hears with the pad's name once it holds a stroke. */
  drawnLabel: string;
}) {
  const theme = useTheme();
  const size = useRef({ width: 1, height: 1 });
  const strokes = useRef(value);
  strokes.current = value;
  const [capped, setCapped] = useState(false);
  // #15990: the strokes are drawn in the pad's own points, so the pen is as wide
  // in every direction and a tap is a round dot of that width. Stretched from
  // the 0-1000 grid, the pen lost half its height and the dot was hard to see.
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);

  const emit = (next: SignatureStrokes) => {
    strokes.current = next;
    onChange(next);
  };
  // What the finger does, always with this render's callbacks.
  const finger = useRef({ down: (_x: number, _y: number) => {}, move: (_x: number, _y: number) => {}, up: () => {} });
  const pointOf = (x: number, y: number) => signaturePoint(x, y, size.current.width, size.current.height);
  finger.current = {
    down: (x, y) => {
      onDrawingChange?.(true);
      const change = beginSignatureStroke(strokes.current, pointOf(x, y));
      setCapped(change.capped);
      emit(change.strokes);
    },
    move: (x, y) => {
      const change = appendSignaturePoint(strokes.current, pointOf(x, y));
      if (change.capped) setCapped(true);
      else if (change.strokes !== strokes.current) emit(change.strokes);
    },
    up: () => {
      emit(finishSignatureStroke(strokes.current));
      onDrawingChange?.(false);
    },
  };
  // A pad that goes away under the finger gives the page back.
  const drawingNow = useRef(false);
  const report = useRef(onDrawingChange);
  report.current = onDrawingChange;
  useEffect(() => () => { if (drawingNow.current) report.current?.(false); }, []);
  // #15916: the pad takes the finger natively, at its first movement. Asked
  // through JavaScript, Android's page scroller had already taken a quick
  // stroke that runs up or down, moved the page and cut the signature off.
  const drawing = useMemo(() => Gesture.Pan()
    .runOnJS(true)
    .enabled(!disabled)
    .minDistance(0)
    .maxPointers(1)
    .shouldCancelWhenOutside(false)
    .onBegin((event) => { drawingNow.current = true; finger.current.down(event.x, event.y); })
    .onUpdate((event) => { finger.current.move(event.x, event.y); })
    .onFinalize(() => { drawingNow.current = false; finger.current.up(); }), [disabled]);

  return (
    <View style={styles.wrap}>
      <GestureDetector gesture={drawing}>
        <View
          testID="signature-pad"
          accessible
          accessibilityLabel={label}
          accessibilityHint={instructions}
          accessibilityValue={value.length > 0 ? { text: drawnLabel } : undefined}
          accessibilityState={{ disabled }}
          onLayout={(event: LayoutChangeEvent) => {
            const { width, height } = event.nativeEvent.layout;
            size.current = { width, height };
            setBox({ width, height });
          }}
          style={[styles.pad, { borderColor: theme.border, backgroundColor: theme.input }]}
        >
          <Svg width="100%" height="100%" pointerEvents="none">
            {box ? value.map((stroke, index) => (
              <Polyline key={index} points={stroke.map((point) => `${drawnAt(point.x, box.width)},${drawnAt(point.y, box.height)}`).join(' ')} fill="none" stroke={theme.foreground} strokeWidth={PEN_WIDTH} strokeLinecap="round" strokeLinejoin="round" />
            )) : null}
          </Svg>
        </View>
      </GestureDetector>
      <Body muted>{instructions}</Body>
      {capped ? <Body>{capLabel}</Body> : null}
      <KeepsRoom style={styles.wrap}>
        <Button label={clearLabel} variant="secondary" disabled={disabled || value.length === 0} disabledReason={disabled ? waitReason : clearReason} onPress={() => { setCapped(false); emit([]); }} />
      </KeepsRoom>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  pad: { height: 180, borderWidth: BORDER_WIDTH, borderRadius: radii.md, overflow: 'hidden' },
});
