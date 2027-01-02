import { Ionicons } from '@expo/vector-icons';
import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { READ_SWIPE_MAX, readSwipeCommits, readSwipeOffset, type ReadToggle } from '../lib/conversationReadToggle';
import { useReduceMotion } from '../lib/reduceMotion';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { PRESS_SPRING_UI } from './PressableScale';
import { Text } from './Text';

/**
 * A Messages row that can be swiped to the right to mark it unread or read
 * (record #13572, look C). The row follows the finger, showing what letting
 * go will do on the strip it uncovers, and returns to its place either way:
 * under Reduce Motion it returns at once. Only a swipe to the right starts it,
 * and an up or down move gives the touch back to the list's scroll. The swipe
 * is never the only way: the row's press-and-hold menu and its named
 * accessibility action do the same, and the strip is hidden from screen
 * readers.
 */
type SwipeAction = ReadToggle | 'complete' | 'restore';

export function ReadSwipeRow({ toggle, ...props }: {
  testID: string;
  /** What letting go will do; null draws the row with no swipe at all. */
  toggle: SwipeAction | null;
  label: string;
  onCommit: () => void;
  /** What the row lies on: the page, or a card, so its fill never shows as a box. */
  surface?: 'page' | 'card';
  children: ReactNode;
}) {
  // A row with nothing to mark builds no gesture and reads no motion setting.
  if (!toggle) return <>{props.children}</>;
  return <SwipeFrame toggle={toggle} {...props} />;
}

function SwipeFrame({ testID, toggle, label, onCommit, surface = 'page', children }: {
  testID: string;
  toggle: SwipeAction;
  label: string;
  onCommit: () => void;
  surface?: 'page' | 'card';
  children: ReactNode;
}) {
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const offset = useSharedValue(0);
  const gesture = useMemo(() => Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX(16)
    .failOffsetY([-12, 12])
    .onUpdate((event) => { offset.set(readSwipeOffset(event.translationX)); })
    .onEnd((event) => { if (readSwipeCommits(event.translationX)) onCommit(); })
    .onFinalize(() => { offset.set(reduceMotion ? withTiming(0, { duration: 0 }) : withSpring(0, PRESS_SPRING_UI)); }),
  [offset, onCommit, reduceMotion]);
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  const reveal = useAnimatedStyle(() => ({ opacity: offset.get() > 0 ? 1 : 0 }));

  return (
    <View style={styles.frame}>
      <Reanimated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={[styles.strip, { backgroundColor: theme.primary }, reveal]}>
        <Ionicons name={toggle === 'complete' ? 'checkmark-circle-outline' : toggle === 'restore' ? 'arrow-undo-outline'
          : toggle === 'unread' ? 'mail-unread-outline' : 'mail-open-outline'} size={22} color={theme.primaryForeground} />
        <Text numberOfLines={2} maxFontSizeMultiplier={1.4} style={[styles.stripLabel, { color: theme.primaryForeground }]}>{label}</Text>
      </Reanimated.View>
      <GestureDetector gesture={gesture}>
        <Reanimated.View testID={testID} style={[{ backgroundColor: surface === 'card' ? theme.card : theme.background }, slide]}>
          {children}
        </Reanimated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden' },
  strip: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: READ_SWIPE_MAX,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  stripLabel: { ...typeface.control, fontSize: 13, lineHeight: 16, textAlign: 'center' },
});
