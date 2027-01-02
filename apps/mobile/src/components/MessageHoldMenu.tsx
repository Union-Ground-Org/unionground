import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Modal } from './AdaptiveModal';
import { overlayEdges, useReadingRegions } from '../lib/readingRegions';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MESSAGE_REACTION_CHOICES, messageReactionLabel } from '../lib/messagingShared';
import { useNativeUi } from '../lib/useNativeUi';
import { useReduceMotion } from '../lib/reduceMotion';
import { useTheme } from '../theme/ThemeProvider';
import { elevation } from '../theme/elevation';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { holdMenuLayout, estimatedMenuHeight, LIFT_PAD, LIFT_SCALE, REACTION_CELL, REACTION_ROW, type HoldAnchor } from './holdMenuLayout';
import { LiftedCopyContext } from './liftedCopy';
import { MessageReactionIcon } from './MessageReactions';
import { Text } from './Text';

// Record #13584: press and hold lifts the message,
// dims the rest, with a row of reactions above it and one short menu below,
// the same on iPhone and Android. The row shows today's reactions (the
// database accepts no others); the menu lists only actions that work for this
// person on this message (W1).

export type HoldMenuItem = { id: string; label: string; destructive?: boolean; onPress: () => void };
// The layout moved to holdMenuLayout.ts; callers and tests keep importing it from here.
export { estimatedMenuHeight, holdMenuLayout, type HoldAnchor };

type Props = {
  anchor: HoldAnchor | null;
  /** The message as it sits in the list, drawn again above the dimmed screen. */
  message: ReactNode;
  mine: string[];
  items: HoldMenuItem[];
  /** Optional non-interactive explanation inside the menu (e.g. a post written in a staff role stays). */
  note?: string | null;
  onReact: (kind: string) => void;
  onClose: () => void;
  /** Runs once the menu is gone from the screen, so a sheet that follows can open. */
  onDismissed?: () => void;
};

const REACTION_NAME_CAP = 1.2;
// The shared label lookup is JavaScript; its answer is always a string.
const reactionName: (kind: string, language: string) => string = messageReactionLabel;

// The menu opens only after the message's state is read, and a choice closes
// it before its action runs (the action guards itself), so nothing in it is
// ever held: no control here is disabled.
export function MessageHoldMenu({ anchor, message, mine, items, note, onReact, onClose, onDismissed }: Props) {
  const theme = useTheme();
  const { t, language } = useNativeUi();
  const reduceMotion = useReduceMotion();
  const window = useWindowDimensions();
  const regions = useReadingRegions(window.width, window.height);
  const insets = overlayEdges(window, useSafeAreaInsets(), regions, anchor);
  const progress = useRef(new Animated.Value(0)).current;
  const [measuredMenu, setMeasuredMenu] = useState<number | null>(null);

  useEffect(() => {
    if (!anchor) { progress.setValue(0); setMeasuredMenu(null); return; }
    // Under Reduce Motion the message does not lift or scale: it is drawn in place.
    if (reduceMotion) { progress.setValue(1); return; }
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [anchor, reduceMotion, progress]);

  // The Modal stays mounted while closed so iPhone reports when it has gone
  // (onDismiss): a sheet opened while it is still leaving can be dropped.
  if (!anchor) return <Modal visible={false} transparent animationType="none" onDismiss={onDismissed} />;
  const layout = holdMenuLayout(anchor, measuredMenu ?? estimatedMenuHeight(items.length + (note ? 2 : 0), window.fontScale), window, insets);
  const scale = reduceMotion ? 1 : progress.interpolate({ inputRange: [0, 1], outputRange: [1, LIFT_SCALE] });
  const cell = (layout.reactionsWidth - 2 * spacing.xs) / MESSAGE_REACTION_CHOICES.length;
  // The names grow with the text size up to 1.2 times, set here rather than by
  // the system, so a cell's height never changes (Android scaled them further).
  const nameScale = Math.min(window.fontScale, REACTION_NAME_CAP);
  const nameSize = { fontSize: 11 * nameScale, lineHeight: Math.ceil(13 * nameScale) };

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose} onDismiss={onDismissed}>
      <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
        {/* The rest of the screen dims evenly; a tap on it closes the menu. */}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: theme.foreground, opacity: Animated.multiply(progress, 0.4) }]} />
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={t('Close')} onPress={onClose} />
        <View accessibilityRole="toolbar" accessibilityLabel={t('React')}
          style={[styles.reactions, { top: layout.reactionsTop, left: layout.reactionsLeft, width: layout.reactionsWidth, backgroundColor: theme.card, borderColor: theme.border }, elevation.level3]}>
          <ScrollView horizontal scrollEnabled={layout.reactionsScroll} showsHorizontalScrollIndicator={layout.reactionsScroll}
            contentContainerStyle={styles.cells} keyboardShouldPersistTaps="handled">
          {MESSAGE_REACTION_CHOICES.map((choice) => {
            const own = mine.includes(choice.kind);
            const name = reactionName(choice.kind, language);
            return (
              <Pressable key={choice.kind} accessibilityRole="button" accessibilityLabel={name}
                accessibilityHint={own ? t('Removes your reaction.') : t('Adds your reaction.')} accessibilityState={{ selected: own }}
                onPress={() => onReact(choice.kind)} style={({ pressed }) => [styles.cell, { width: cell }, pressed ? { backgroundColor: theme.muted } : null]}>
                <View style={[styles.mark, { backgroundColor: theme.secondary, borderColor: own ? theme.primary : 'transparent' }]}>
                  <MessageReactionIcon kind={choice.kind} glyph={choice.glyph} />
                </View>
                <Text accessible={false} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} allowFontScaling={false}
                  style={[styles.cellName, nameSize, { color: own ? theme.primary : theme.mutedForeground }]}>{name}</Text>
              </Pressable>
            );
          })}
          </ScrollView>
        </View>
        <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
          style={[styles.lifted, { top: layout.messageTop - LIFT_PAD, left: layout.messageLeft - LIFT_PAD, width: layout.messageWidth + 2 * LIFT_PAD, height: layout.messageHeight + 2 * LIFT_PAD, backgroundColor: theme.background, transform: [{ scale }] }]}>
          {/* The copy is drawn on the page colour, so the original under it never shows through (seen on iPhone, ledger 1438). */}
          <LiftedCopyContext.Provider value>{message}</LiftedCopyContext.Provider>
        </Animated.View>
        <View accessibilityRole="menu" accessibilityLabel={t('Message actions')}
          style={[styles.menu, { top: layout.menuTop, left: layout.menuLeft, width: layout.menuWidth, height: layout.menuHeight, backgroundColor: theme.card, borderColor: theme.border }, elevation.level3]}>
          <ScrollView scrollEnabled={layout.menuScrolls} showsVerticalScrollIndicator={layout.menuScrolls} contentContainerStyle={styles.menuContent}
            onContentSizeChange={(_width, height) => { const next = Math.ceil(height); setMeasuredMenu((current) => (current === next ? current : next)); }}>
            {items.map((item, index) => (
              <Pressable key={item.id} accessibilityRole="menuitem" accessibilityLabel={item.label}
                onPress={item.onPress}
                style={({ pressed }) => [styles.item, index > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border } : null, pressed ? { backgroundColor: theme.muted } : null]}>
                <Text style={[styles.itemLabel, { color: item.destructive ? theme.destructive : theme.foreground }]}>{item.label}</Text>
              </Pressable>
            ))}
            {note ? (
              <View style={[styles.noteBox, items.length > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border } : null]}>
                <Text accessibilityRole="text" style={[styles.noteLabel, { color: theme.mutedForeground }]}>{note}</Text>
              </View>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  reactions: { position: 'absolute', height: REACTION_ROW, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.xs, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth },
  cells: { flexDirection: 'row', alignItems: 'center' },
  cell: { height: REACTION_CELL, minWidth: minimumTouchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: radii.md, gap: 2 },
  mark: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  cellName: { ...typeface.control },
  lifted: { position: 'absolute', overflow: 'hidden', padding: LIFT_PAD, borderRadius: radii.sm },
  menu: { position: 'absolute', overflow: 'hidden', borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth },
  menuContent: { paddingVertical: spacing.xs },
  item: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.xs },
  itemLabel: { fontSize: 16, lineHeight: 22, ...typeface.control },
  noteBox: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  noteLabel: { fontSize: 14, lineHeight: 19, ...typeface.body },
});
