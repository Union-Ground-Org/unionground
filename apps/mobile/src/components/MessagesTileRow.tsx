import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { PressableScale } from './PressableScale';
import { Text } from './Text';
import {
  messagesTileAccessibilityLabel,
  messagesTileCountText,
  shownMessagesTiles,
  type MessagesTile,
} from '../lib/messagesHomeTiles';
import { useNativeUi } from '../lib/useNativeUi';
import { haptics } from '../services/haptics';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing, typography } from '../theme/tokens';

/**
 * The row of tiles under search on the phone's Messages home (standards 4.1, Messages).
 * As drawn: equal white tiles on the card hairline, each a count
 * over its name, in the order Catch up, Threads, Later, Drafts. The tiles come
 * from `useMessagesHomeTiles`; with none it draws nothing, no gap and no
 * heading.
 * At large text sizes the four tiles wrap two by two.
 */
export function MessagesTileRow({ tiles }: { tiles: readonly (MessagesTile | null | undefined)[] }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const large = useWindowDimensions().fontScale >= 1.4;
  const shown = shownMessagesTiles(tiles);
  if (shown.length === 0) return null;
  return (
    <View testID="messages-tile-row" style={[styles.row, large && styles.wrap]}>
      {shown.map((tile) => (
        // The shared press primitive styles only its surface, so the cell carries the tile's share of the row.
        <View key={tile.key} style={[styles.cell, large && styles.half]}>
          <PressableScale
            testID={`messages-tile-${tile.key}`}
            accessibilityRole="button"
            accessibilityLabel={messagesTileAccessibilityLabel(tile, t)}
            accessibilityState={{ busy: tile.count === 'loading' }}
            onPress={() => { void haptics.select(); tile.onPress(); }}
            // Ledger 1485: the press wrapper grows to the cell, so every tile
            // in the row is as tall as the tallest, and the tile rests flat on
            // its hairline as drawn (elevation 0), lowering only when pressed.
            hostStyle={styles.host}
            resting={elevation.level0}
            style={[styles.tile, { backgroundColor: theme.card, borderColor: theme.border }]}
          >
            <Text style={[styles.count, { color: theme.foreground }]}>{messagesTileCountText(tile.count)}</Text>
            <Text style={[styles.label, { color: theme.mutedForeground }]}>{tile.label}</Text>
          </PressableScale>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  wrap: { flexWrap: 'wrap' },
  // Yoga reads the width on each layout. A positive flex would ignore the
  // half width (#15416) or keep it after the text shrinks (#15752).
  cell: { flexGrow: 1, width: '0%', minWidth: 0 },
  half: { width: '48%' },
  host: { flexGrow: 1 },
  tile: {
    flexGrow: 1,
    minHeight: minimumTouchTarget,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    justifyContent: 'center',
  },
  // A count shows in the strong control face (tokens: "a count, a strong label").
  count: { ...typography.controlStrong, fontSize: 20, lineHeight: 24, minHeight: 24 },
  label: { ...typography.body, fontSize: 14, lineHeight: 18 },
});
