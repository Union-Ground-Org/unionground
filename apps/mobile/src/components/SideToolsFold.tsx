import { Ionicons } from '@expo/vector-icons';
import { useRef, useState, type ReactElement } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';

import { FontScaleRelayout } from './FontScaleRelayout';
import { useNativeUi } from '../lib/useNativeUi';
import { haptics } from '../services/haptics';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

type Position = { left?: number; right?: number; top: number; height: number; width: number };

// A closed iPhone Duo on its side has room for two controls between the clock
// and the tabs. + keeps the first and this button holds the page's tools in the
// second, so one column still runs down the edge.
// A tap opens the tools beside it
// as the labelled row they are above bottom tabs. Any tap in the row closes it,
// on the tool already chosen too, and so does a tap outside it. A new strip
// closes it as well, for a choice made with a screen reader.
export function SideToolsFold({ strip, side, position, edges, hidden }: {
  strip: ReactElement;
  side: 'left' | 'right';
  position: Position;
  /** The page's safe edges, so the open row stays inside the page. */
  edges: { left: number; right: number };
  /** + has its own choices open. */
  hidden: boolean;
}) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const [openFor, setOpenFor] = useState<ReactElement | null>(null);
  const open = openFor === strip && !hidden;
  const top = position.top + position.height - minimumTouchTarget;
  const other = side === 'left' ? 'right' : 'left';
  // A drag scrolls the row; only a tap closes it.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const place = (event: GestureResponderEvent) => ({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
  const endTouch = (event: GestureResponderEvent) => {
    const from = touch.current;
    const to = place(event);
    touch.current = null;
    if (from && Math.hypot(to.x - from.x, to.y - from.y) < spacing.sm) setOpenFor(null);
  };
  return (
    <>
      {open ? <Pressable accessible={false} importantForAccessibility="no" testID="side-tools-outside" style={StyleSheet.absoluteFill} onPress={() => setOpenFor(null)} /> : null}
      <View
        pointerEvents={hidden ? 'none' : 'box-none'}
        accessibilityElementsHidden={hidden}
        style={[styles.button, { [side]: position[side], top, opacity: hidden ? 0 : 1 }]}
      >
        <Pressable
          testID="side-tools-fold"
          accessibilityRole="button"
          accessibilityLabel={t('Tools')}
          accessibilityState={{ expanded: open }}
          onPress={() => { void haptics.select(); setOpenFor(open ? null : strip); }}
          style={({ pressed }) => [styles.round, elevation.level2, {
            backgroundColor: open ? theme.primary : pressed ? theme.muted : theme.card,
            borderColor: open ? theme.primary : theme.border,
          }]}
        >
          <Ionicons name={open ? 'close' : 'options-outline'} size={22} color={open ? theme.primaryForeground : theme.primary} accessible={false} allowFontScaling={false} />
        </Pressable>
      </View>
      {open ? (
        <View
          testID="side-tools-row"
          pointerEvents="box-none"
          onAccessibilityEscape={() => setOpenFor(null)}
          style={[styles.row, { top: top - spacing.xs, [side]: edges[side] + spacing.sm, [other]: edges[other] + spacing.sm, justifyContent: side === 'right' ? 'flex-end' : 'flex-start' }]}
        >
          {/* A surface of its own, or the page shows between the tools. */}
          <View onTouchStart={(event) => { touch.current = place(event); }} onTouchEnd={endTouch} style={[styles.tray, elevation.level3, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <FontScaleRelayout>{strip}</FontScaleRelayout>
          </View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  button: { position: 'absolute', width: minimumTouchTarget, height: minimumTouchTarget },
  round: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  row: { position: 'absolute', height: minimumTouchTarget + 2 * spacing.xs, flexDirection: 'row' },
  tray: { flexShrink: 1, flexDirection: 'row', padding: spacing.xs, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth },
});
